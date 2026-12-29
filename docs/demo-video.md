# Exporting the demo as video

The demo (epic [#1643](https://github.com/openzigs/onyourleft/issues/1643)) renders to a video file
for social media and the README: WebM, and MP4 where the machine's encoder allows. The render is
offline and deterministic. It runs locally or on a standard GitHub runner, with no paid service
([#1655](https://github.com/openzigs/onyourleft/issues/1655)).

## Render one

```sh
pnpm --filter @onyourleft/web run build:demo
pnpm --filter @onyourleft/web run demo:video -- --preset climb --seconds 30 --size 1920x1080 --fps 30
```

This writes `apps/web/demo/dist/video/climb-1920x1080.webm`, and `climb-1920x1080.mp4` when the
machine's `ffmpeg` has `libx264`. It needs `ffmpeg` on the `PATH` and the pinned Chromium
(`pnpm --filter @onyourleft/web exec playwright install chromium`). Neither is shipped.

| Option | Values | Default |
|---|---|---|
| `--preset` | `climb`, `sprint`, `group`, `hill`, or `youtube`: the captioned feature tour | `climb` |
| `--seconds` | seconds of ride, positive; `seconds × fps` must be whole; not with `youtube`, whose length is its scenes' | `30` |
| `--fps` | whole frames a second, 1 to 60 | `30` |
| `--size` | `WIDTHxHEIGHT`, each even, 64 to 9998 | `1920x1080` |
| `--route` | a route `demo:bake` wrote into `demo/dist/routes/` | none: the synthetic road |
| `--out` | a directory | `apps/web/demo/dist/video` |
| `--mp4` | `auto`, `on` (fail without `libx264`), `off` | `auto` |

`--no-realistic` answers the realistic world's files with a 404, so the render draws the stylised
world the demo falls back to. The checks use it.

## The YouTube feature tour, with captions

```sh
pnpm --filter @onyourleft/web run build:demo
pnpm --filter @onyourleft/web run demo:video -- --preset youtube --size 1920x1080 --fps 30
```

writes `youtube-1920x1080.webm` (and `.mp4`): about 80 seconds of scenes with a title and captions
burned into the frames, then four seconds of the closing card
([#3074](https://github.com/openzigs/onyourleft/issues/3074)). With `--route <id>` the scenes marked
`route: true` ride that baked route, and their captions about map data are drawn; on the synthetic
road those captions are left out, because no map data is shown.

**The words are in [`apps/web/demo/captions/youtube.ts`](../apps/web/demo/captions/youtube.ts)**, one
scene a block: which preset it rides, for how many seconds, and each caption's start, length, text
and placement (a centred `title` or a lower third). Edit them there; no code changes. Every line must
be a claim the product makes on the day of the render. `src/demo/caption-claims.ts` refuses, in
`pnpm run test` and in `demo:video:check`:

- a caption naming a feature its scene does not show: `climb` needs the lead rider on a gradient of
  6 % or more for the caption's whole time, `group` needs two riders or more in the camera's frame for
  its whole time, and `map-data` a scene marked `route: true`;
- the load-metric trademarks, a competitor's name, and "validated", "accurate to" or "professional
  fit";
- captions that overlap or sit under a second apart, run past their scene, or stay up under three
  seconds.

The page draws the captions itself (`src/demo/caption-script.ts`, `DemoPage.tsx`), in the display
face on the HUD's opaque backing, sized to the frame's height so a 1080p video reads at 720p. The
title sits above the middle, the lower third between the HUD's bottom panels; neither covers a HUD
panel or the map credit. Each fades in and out over half a second. To preview a scene live, open the
built demo with `?captions=youtube&scene=<id>`: there a visitor who asked for reduced motion sees each
caption cut in and out instead.

The tour always ends on the closing card, which carries the project's address, and the map credit
when a scene rode a baked route.

## How it works, and why `ffmpeg`

`tools/demo/render-video.ts` opens the built demo with `?render`. That gives the page a clock that
moves only when the render steps it (`src/demo/render-clock.ts`). Each step is exactly `1000 / fps`
milliseconds of ride, however long the frame takes to draw. `page.screenshot` then captures the
whole frame as a PNG: the WebGL world, the ride HUD over it (`HudCore`, #1650) and its map credit.
The PNGs are piped into `ffmpeg`:

- **WebM**: VP9 (`libvpx-vp9`), constant quality, one thread.
- **MP4**: H.264 (`libx264`), one thread, `+faststart`.

The issue left the encoder to the pull request: WebCodecs in the page with a muxer, or frames piped
to `ffmpeg`. It is **`ffmpeg`**. WebCodecs encodes a canvas, and the HUD is DOM over the canvas, so
it would have to be drawn into the canvas a second time, which #1655 rules out. Screenshots already
hold both. `ffmpeg` is a tool on the machine that renders, so the project adds no dependency and no
licence or notice changes. The runner image has no `ffmpeg`, so CI installs it with `apt-get`.

In render mode the page shows the demo's label and the stage only. The heading, the status line,
the map-data disclosure and the source offer are for a visitor, and a video carries its own credit.
The stage is never moved down the quality ladder: a render is drawn at the rung it started on, the
realistic world's top unless that world could not load.

## Same input, same video

Two renders of the same request decode to the same frames: the page draws from the ride's time
alone, the realistic world loads whole before the first step, the fonts load first, and both
encoders run on one thread. On a Mac, two renders also wrote byte-identical WebM and MP4 files. The
check compares decoded frames and only prints whether the files themselves match, because a
different `ffmpeg` build may write different container bytes.

## A baked route's credit (ADR 0056 D-8)

With `--route`, every frame carries **© OpenStreetMap contributors** in the HUD's corner, burned into
the pixels (D-8.2). The video then ends with **four seconds of a closing card** (D-8.3) after the
ride's own seconds: the credit, ODbL §4.3's notice, and the OpenStreetMap copyright and ODbL
addresses written out, since a video cannot link. So a render of 30 seconds at 30 fps on a baked
route is 900 frames of ride and 120 of the card. A render whose route does not load is refused, not
rendered without its map data.

Whoever publishes such a video names the route data's release asset beside it (ADR 0056 D-4.3).
That release is not built yet ([#1932](https://github.com/openzigs/onyourleft/issues/1932)), so the
card does not carry its address.

## The checks

```sh
pnpm --filter @onyourleft/web run build:demo
pnpm --filter @onyourleft/web run demo:video:check
```

`tools/demo/demo-video.video.spec.ts`, run under `playwright.video.config.ts`, renders small,
short videos and reads each one back **from the file**:

- the frame count, by `ffprobe`: exactly `seconds × fps`, in each container;
- each frame's digest, by `ffmpeg -f framemd5`: two renders match at the first, middle and last
  frames;
- the HUD's primary readings, as a decoded pixel test against the panel's box;
- the credit's box on a baked route, against the same box on the synthetic road as the control;
- the closing card at the end of the baked route's video, and not at the end of the road's;
- the YouTube tour at 1280 × 720 and one frame a second: its script claims only what its scenes show,
  each caption's backing is in the pixels in the middle of its time and not the frame before or after
  it, and it covers no HUD panel; on the fixture route the map-data caption is drawn, no caption
  covers the credit, and the credit stays in the pixels under them;
- two renders of the tour, at 320 × 180, decode to the same frames, every one of them.

At 1280 × 720 two renders are not frame-identical: the world itself differs in a few pixels at the far
left horizon from a frame that varies (the climb preset's 83rd second, before #3074 too), and VP9
carries that into every later frame. So the every-frame comparison is made at the small size, where
the world is the same, and the caption checks at 720p read shares of colour.

The baked route is the synthetic corridor fixture, never OpenStreetMap data (ADR 0056 D-9). The
checks are not part of the browser gate and do not run on every pull request. They need `ffmpeg`.

## On GitHub

[`.github/workflows/demo-video.yml`](../.github/workflows/demo-video.yml), **Demo video**, runs by
hand (`workflow_dispatch`, with `seconds`, `size` and `fps` inputs), on `ubuntu-latest`. It runs
the checks, then renders the three presets and the YouTube tour in parallel on the synthetic road and uploads each as an
artefact, `demo-video-<preset>`. It uses no secret.

A pull request that changes the video tooling or the demo code the render drives
(`apps/web/src/demo/`, `apps/web/tools/demo/`, the demo's entry page and build config, and the gate
files the render imports; the workflow's `paths` list them) runs the checks only. Every other pull
request runs nothing here.

## Capture mode: the real app at 1080p60

The demo build cannot host the game screen (`tools/demo/forbidden-modules.ts` keeps the trainer,
the store and `net/` out of it), so the demo video's scenes (epic
[#3151](https://github.com/openzigs/onyourleft/issues/3151)) are recorded from the **real app** in
capture mode ([#3152](https://github.com/openzigs/onyourleft/issues/3152)).

```sh
pnpm --filter @onyourleft/web run capture -- --scene route-hud --seconds 20
```

This builds the app into `apps/web/capture/dist/app` and writes
`apps/web/capture/dist/route-hud-1920x1080-60fps.mp4`: H.264 High
profile, yuv420p, 1920×1080, 60 fps, CRF 16, `+faststart`. The issue allowed CRF 16 or at least
12 Mb/s; it is CRF 16, constant quality. The stylised world compresses well, so 20 s of `route-hud`
came to about 4.9 Mb/s on a Mac. It needs `ffmpeg` with `libx264` on the `PATH` and the pinned
Chromium, as the demo's render does. That run took four minutes for 1,200 frames.

| Option | Values | Default |
|---|---|---|
| `--scene` | `route-hud`, `climb`, `delivery`, `lap-race`, `workout`, `pacer`, `free-ride`, `park`, `pacer-gap`, `group-ride` | `route-hud` |
| `--seconds` | seconds of ride, positive; `seconds × fps` must be whole | `20` |
| `--fps` | whole frames a second, 1 to 60 | `60` |
| `--size` | `WIDTHxHEIGHT`, each even, at least 64 | `1920x1080` |
| `--out` | a directory | `apps/web/capture/dist` |
| `--start` | `free-ride` only: where the ride starts, `<lat>,<lon>` in decimal degrees | none: required |
| `--archive` | `free-ride` and `park` only: a local copy of the basemap archive (`.pmtiles`) | none: required |
| `--shot` | a shot of the demo film, in place of `--scene`: see §"Film shots" below (#4937) | none |
| `--script` | `youtube`: the whole video from its scene script, in place of `--scene` and `--seconds` (#3156) | none |
| `--music` | `--script` only: `aurora-ride`, the music bed mixed under the whole video (#3223) | none: silent |

### How it works

`tools/capture/render-capture.ts` opens the built app (`apps/web/capture/dist/app`) in Chromium, answering
every file from disk and refusing every other origin, as the demo's render does. Before the app's
first script runs, `tools/capture/capture-clock.ts` replaces the page's `performance.now`, `Date`,
`requestAnimationFrame` and timers. The capture then:

1. imports a synthetic route through the Routes page's own form. It is about 9.5 invented
   kilometres from 0° 0° under the placeholder name *Capture loop*, so no real street or place is
   on screen. It runs 8 km north and swings 1.2 km east and then west, so the HUD's map draws it as
   an S, not a straight line. Each of its two rises climbs 90 m over two kilometres north, over 4 %
   for most of a kilometre of road and about 6 % at its steepest (#3223), so the `climb` scene
   films a real climb.
   It also sets the rider's weight on the Settings page, so W/kg has one to read. Before that, the
   browser profile already holds the device's choices (#3175, below);
2. opens `#/game?capture=<scene>`, with `route=` the scene's built-in level or circuit when it
   names one, holds the clocks at 10:30 UTC on a midsummer morning, and presses that route's
   *Ride*;
3. runs animation frames at that one instant until the ride has drawn the **realistic** world
   (`render-capture.ts` §`warmUp`, #3175). None of these frames is in the video, and no ride time
   passes during them, so no frame of the stylised world the realistic one replaces is written.
   The timers keep real time until the first step, because the renderer's warm-up waits for the
   GPU on a timer. The capture stops if the realistic world has not arrived within two minutes;
4. for each frame, steps every clock by exactly `1000 / fps` ms, lets React commit, and screenshots
   the page: the WebGL world and the full `HudPanel` over it. The PNGs go to `ffmpeg`, through the
   demo's own encoder.

So frame *n* is the ride at *n / fps* seconds, however long the machine takes to draw it. The
capture stops if a step does not draw the world exactly once, or draws it in the stylised world
(`render-capture.ts` §`frameProblem`). Beside the video it writes the ride's
event log, `<scene>-<size>-<fps>fps.events.json` (#3153): the round's or race's seed and what it
dealt, each scripted press, each change of score, each lap and each workout block, with the frame
it happened on. Two captures of one scene are the same ride when their logs are equal.

### What `?capture=` is in the app

`src/game/capture-scene.ts` holds the switch and the scenes. A capture ride is a simulated ride
(`?simulate=`), built by `GameView.tsx` §`useSimulatedRide` with **no trainer port, no room, no
rooms and no Delivery round**. It never writes to a trainer, records nothing and posts nothing. It
differs in three ways:

- its power, cadence and heart rate follow the scene's script on the ride's clock, where a
  simulated ride's cadence and heart rate are invented by `simulated-body.ts` (#3210);
- the HUD carries no *Simulated ride* mark, because the video is the HUD a rider sees;
- the recorder's figures (*Moving*, *Elapsed*, the ride so far and *Calories*) are folded in memory
  from the same readings by `capture-recording.ts`, with the recorder's own `rideTotals`, and are
  dropped with the screen.

**Only the capture tool's build reads the switch.** `pnpm run capture` builds the app with
`vite build --mode capture`; every other build, every release among them, is `production`, where
`captureSceneFromHash` answers `undefined` before it reads the address, so a link carrying
`?capture=` opens an ordinary ride. The scenes are not in that bundle, and
`tools/capture/capture-stays-out.ts` fails a product build that carries one, finding the scene
table by the mark every scene's id begins with (`oyl-capture-scene:`), never by a name such as
`delivery` that the product carries anyway. The capture build is written to
`apps/web/capture/dist/app`, never to `apps/web/dist`, which is Capacitor's `webDir`, so an app
built by hand after a capture never reads `?capture=` (#3153).
`src/game/capture-wiring.test.tsx` proves the stepped clock, and `simulated-rider-wiring.test.tsx`
proves that a capture reaches no trainer and starts no recording. The instance scenes are #3155.

### Only the realistic world, and the whole HUD (#3175)

The owner, 2026-11-25: *"Ensure it only has the realistic world"* and *"make sure the video shows
all of the hud"*. A fresh browser profile reads every device setting as its default, and three
defaults are not that video: the realistic world is off (ADR 0026 D-3), the ride controls fade after
five seconds with no input, and a Delivery round draws its game strip, power and the round alone.

- **The device's choices.** `tools/capture/capture-device.ts` writes the realistic world *on*, the
  ride controls' auto-hide *off* and a Delivery round's HUD as *everything*, each through the
  function Settings writes it with, under its own key, into the profile's `localStorage` before the
  app's first page loads (Playwright's `storageState`). The app reads them as it reads any rider's;
  the game and the HUD have no capture branch for any of the three. No scene opts out, and neither
  `CaptureScene` nor a script's scene has a field to opt out with.
- **No stylised frame.** Each frame of a capture ride tells the capture tool which world the view
  drew (`window.__oylCapture.world`, read from the view itself, `port.ts` §`GameView.drawnWorld`).
  The warm-up waits for `realistic`, and the capture stops on any counted frame that is not.
- **The top rung, held.** A capture's frame times are the step's, not the device's: at 5 fps every
  frame is 200 ms, which the ladder reads as a device far too slow for realism. So a capture ride
  does not feed the quality ladder (`GameView.tsx`, beside `nextWorldQuality`), and stays on the
  realistic world's top rung for the whole scene.
- **The whole HUD.** On every captioned frame of a script, the page looks for every panel the
  scene's mode draws (`video-script.ts` §`scenePanels`): the readings, the totals, the elevation
  profile, the map and the ride controls, and the mode's own (the workout strip, the pacer's and
  the best ride's readings, the race's standings and item, the round's houses and throw buttons).
  A workout's strip is drawn in the map's place (#1307), so a workout scene has no map to ask for.
  The render stops on a frame where one is missing or faded. The closing card covers the frame and
  is not asked.

### Free ride (#3154)

```sh
pnpm --filter @onyourleft/web run capture -- --scene free-ride --seconds 40 \
  --start <lat>,<lon> --archive /path/to/basemap.pmtiles
```

- **Blocks from local disk.** The open world reads its blocks as range requests on the basemap
  archive's one URL (`world-data/corridor-source.ts`). The capture tool answers that URL from the
  `--archive` file (`render-capture.ts` §`archiveRange`), so nothing waits on the network. The URL
  is the one the capture build was made with (`map/basemap.ts` §`readBasemapConfig`), read as
  the build reads it: the environment and `apps/web`'s `.env`, `.env.local`, `.env.capture` and
  `.env.capture.local` files (`render-capture.ts` §`captureArchiveUrl`).
  The terrain archive is refused, so a capture's open-world road is flat.
- **The request log.** Beside the video, `<scene>-<size>-<fps>fps.requests.json` counts the app's
  files and the archive's ranges answered from this machine, and lists every other request by
  origin and path. Every request is answered or refused inside the browser
  (`context.route`), so none leaves the machine; the log says which were asked.
- **The start** is the command's, never one kept in this repository. The tool writes it into the
  game's address as `start=` beside `capture=`, and only the capture build reads it
  (`src/game/capture-free-ride.ts` §`captureOpenWorldStart`), as a pin on the picker's map would.
- **Junctions.** The scene presses *left* at the first junction after 2 s and *right* at the next,
  through the HUD's own turn buttons, one junction a press (`capture-scene.ts` §`CaptureCue`).
- **No real street or place names on screen** (the owner's rule of 2026-11-24). On a capture every
  street is shown by a placeholder from a fixed list (`capture-free-ride.ts`
  §`CAPTURE_STREET_NAMES`), on the road and in the junction prompt alike, through the session's one
  source of names (`open-world/session.ts` §`renamedStreets`). The minimap draws lines and no
  names, and the open world's card is *Open world*. The other scenes ride a synthetic route, a
  built-in level or a built-in circuit, whose names are this project's own.

**The final render uses the real basemap** (#3175): the project's basemap release on R2, the archive
`VITE_BASEMAP_PMTILES_URL` names, or a local extract of it around the start
(`pmtiles extract <release URL> extract.pmtiles --bbox=<west,south,east,north>`), handed to
`--archive`. A few kilometres square is enough for the scene's sixteen seconds. So the free ride
shows real roads, buildings and land use, with every street named by a placeholder.

The open world's invented test block (`src/game/open-world/fixture-testing.ts`
§`openWorldFixtureArchive`, no OpenStreetMap data) is for tests only: it can be written to a file
and handed to `--archive`, with `--start` at its start pin, to try the scene with no map at all, but
it has no buildings and is never the video's.

### The modes' scenes (#3153)

| Scene | Opens on | What is scripted |
|---|---|---|
| `delivery` | the first built-in level, *Morning Round*, 680 m in | the round's seed; a throw at each house as a rider aims it, so the parcel lands on the step |
| `lap-race` | the built-in circuit *Bellwether Loop* | the race's seed, five seeded `brisk` bots (no instance), four laps, the rider at the bots' own 2.8 W/kg so the scene stays in the group, with a bot's attack from Go in frame (#3198, `capture-lap-race-wiring.test.tsx`); an item used once one is held, after its second |
| `workout` | the synthetic route | a tailored built-in (`#/ride?workout=built-in:sweet-spot-3x12&length=45&intensity=5`) from 10 s before its warm-up ends, its ERG target held at a 250 W threshold |
| `pacer` | the synthetic route | the pacer at 3.1 W/kg, and the rider's "own best" as a bundled synthetic ride at 31 km/h |
| `climb` | the synthetic route, 1,000 m in (#3223) | over 5 % from its first frame; power and heart rate rise and cadence falls as the climb bites (240 W to 345 W, 88 rpm to 77, 140 bpm to 160). A capture of 16 s at 5 fps read +5.2 % at 4 s and +5.3 % at 14 s on the HUD |

- **Seeds.** Delivery's round seed and the lap race's are drawn from `crypto.getRandomValues` at the
  press on every ride. A scene's `seed` is the only other source, and only the capture build reads a
  scene. `capture-modes-wiring.test.tsx` proves a release build, `?capture=` and all, and the capture
  build without `?capture=` still draw from crypto.
- **No rider data.** A capture keeps Delivery's week, the levels finished and the assist settings in
  an empty store in memory (`capture-scene.ts` §`captureStorage`), and never asks the store for a
  ghost: its ghost is the bundled synthetic one, or none. A capture writes nothing to a trainer.
- **The workout's trainer** is `capture-workout.ts`: it holds the ERG target and the power read is
  the target, as an ERG trainer makes it. Nothing is written to a device.
- **Laps.** A capture that crosses a course's line keeps its laps in memory with the recorder's own
  rule, so the lap panel shows them and *Lap* counts from the line.
- The lap race's countdown is ten seconds, and its first pick-up is a quarter of the way round, so
  on *Bellwether Loop* the item is used about 100 s into the ride. Capture the scene long enough.

### The scene script: the whole video, captioned (#3156)

```sh
pnpm --filter @onyourleft/web run capture -- --script youtube \
  --start <lat>,<lon> --archive /path/to/basemap.pmtiles
```

renders the whole video from **one scene script** and writes three files to
`apps/web/capture/dist`:

- `youtube-1920x1080-60fps.mp4`: every scene in order, as **one** H.264 file. Each scene is
  ridden in the real app in turn, and every frame goes into the same encoder, so nothing is joined
  or re-encoded. It is encoded as `youtube-1920x1080-60fps.partial.mp4` and renamed only once it
  holds every frame, so a render that stops part-way leaves an earlier video as it was;
- `youtube-1920x1080-60fps.srt`: every caption, timed in the whole video. The closing card's
  entry carries the map credit lines that the card shows;
- `youtube-1920x1080-60fps.chapters.txt`: the chapter list for the YouTube description
  (`0:00 On Your Left`, `0:10 The HUD`, …), one line per scene that starts a chapter;
- `youtube-1920x1080-60fps.description.txt` (#3223): the description's draft: the chapter list,
  then the closing card's credits and the project's address, then the music's credit when the
  video carries the bed. It has no words of its own; the owner writes the rest.

The script rides the free ride, so it needs `--start` and `--archive` as that scene does.
`--size`, `--fps` and `--out` work as they do for one scene. Each scene's event and request logs
go in `youtube-scenes/<scene>/`.

**The words and scenes are in
[`apps/web/tools/capture/scripts/youtube.ts`](../apps/web/tools/capture/scripts/youtube.ts).**
Each scene is a capture scene, ridden from its start and written from `from` seconds in, for
a whole number of seconds. It may start a chapter, and it has captions. A caption has a
start, a length and its text. It is either placed (a centred `title`, a `lower-third`, or the
closing `card`) or a **callout**, which names the HUD panel it explains
(`video-script.ts` §`CALLOUT_PANELS`: `readings`, `gradient`, `calories`, `elevation`, `map`,
`workout`, `pacer`, `best`, `standings`, `item`, `houses`, `throw` and others). The owner approves
every line before the final render, as on #3074.

The epic's scenes 9 (group ride) and 11 (after the ride, the AI write-up) need a self-hosted
instance. They come from [#3155](https://github.com/openzigs/onyourleft/issues/3155), which the
owner holds, and are left out of the script; comments in the file mark where they go.

The owner's rulings of 2026-11-25 on the final render
([#3223](https://github.com/openzigs/onyourleft/issues/3223)) shaped the script as it is now:

- **No workouts scene.** The `workout` capture scene is still there for `--scene workout`.
- **The trainer scene rides a real climb**: the `climb` capture scene, over 4 % for the whole
  scene, with the gradient's callout and then the readings' over it, where power, cadence and heart
  rate move with the effort. `video-script.test.ts` reads the road through the Routes page's GPX
  decoder and the ride's own `gradeAt`, and holds the scene's every possible position to 4 % or more.
- **No caption over held readings.** `route-hud`'s script goes on to 150 s, so the *Worlds* scene,
  written from two minutes in, no longer films 205 W, 86 rpm and 141 bpm standing still; a test holds
  every caption of the script to at least one moving reading.
- **No long empty road at the start.** The video opens in the open world, on real streets, from
  20 s into the free ride (after the seconds the free-ride scene films), and the HUD tour is 16 s,
  not 31: the climb profile, the map and the totals. The readings and the gradient are called out
  over the climb instead.

#### Music, for the YouTube cut only (#3223)

```sh
pnpm --filter @onyourleft/web run capture -- --script youtube --music aurora-ride \
  --start <lat>,<lon> --archive /path/to/basemap.pmtiles
```

mixes the app's own menu loop under the whole video: *Upbeat Game Loop - Aurora Ride* by Venus17
(Freesound 841299, CC0), the file the menus play (`apps/web/public/audio/upbeat-game-loop-aurora-ride.ogg`,
its `ASSETS.toml` row the record). `--music` takes a name from `capture-args.ts` §`SCRIPT_MUSIC`,
never a path, so a video can only carry a track whose licence this repository records, and the
description's credit comes from the same entry.

Once every frame is encoded, `ffmpeg` mixes the bed in (`capture-args.ts` §`musicMuxArgs`): the
picture is copied, not encoded again; the 16-bar loop is repeated by `aloop` with no gap at the join,
cut to the video's length, 4 dB down (the file is mastered at about −14 LUFS integrated, so the bed
sits near −18, under YouTube's −14 reference), faded in over 2 s and out over the last 3, as
48 kHz stereo AAC. The mixed file is written beside the silent one and only then named
`youtube-…mp4`; a mix that fails leaves the silent partial and any earlier video as they were. The
music file is looked for before the first frame is rendered.

Without `--music` the video is silent, as every capture is (`-an`), and the demo's own renders
(`demo:video`, the GitHub Pages demo's) stay silent whatever is asked: `tools/demo/video.ts`
encodes with `-an`, which `video.test.ts` pins.

#### What a script may say

`tools/capture/video-script.ts` §`scriptProblems` checks the script before a frame is rendered.
`video-script.test.ts` holds every shipped script to the same check in `pnpm run test`. It refuses:

- a caption claiming a feature its scene does not ride: `delivery` (a built-in level with
  throws), `lap-race` (a built-in circuit's race), `workout`, `junction` (a free ride, from its
  first scripted turn on), `pacer`, and `instance`, which no capture scene rides until #3155.
  A callout to a panel that only one mode draws, such as the standings or the throw buttons, claims
  that mode, whatever the caption claims itself;
- a word for a feature only an instance runs ("AI", "instance") anywhere but a line of the closing
  card that begins "Optional on your own instance:". The AI pacer and AI bots exist but are not
  filmed until #3155, so the card may state them as optional and nothing else may name them;
- the load-metric trademarks, a competitor's name, and "validated", "accurate to" or "professional
  fit". The word list is `src/demo/caption-words.ts`, shared with the demo's tour;
- a caption up for under 3 or over 6 seconds (a `card` may be up for 10, since it carries the
  project's address and the map credit), one that runs past its scene, or one less than a
  second from the next; a scene under 6 seconds; a chapter list that YouTube would not read (the
  first chapter at 0:00, three or more chapters, each 10 seconds or longer);
- lines under a caption's words, or the logo, on anything but a `title` or a `card`.

#### The opening: the logo, and the platforms line (#3175)

The opening title is drawn under the project's logo, centred: `src/brand/logo-dark.webp`, the
app's own file, drawn no larger than its own 512 × 408 pixels (20 % of the frame's height, so
216 pixels tall at 1080p, small enough that the title sits between the HUD's top panels and the
rider) and never scaled up, so it is sharp at 1080p and no cleaned copy is needed. Its edge was checked on the dark frame: the sticker outline is clean, with no green-screen
halo. Beneath it is the owner's platforms line, **"On Android, and in Chrome or Edge on your computer. iOS coming soon."**, which the
closing card carries too; `video-script.test.ts` pins the wording.

#### Captions and callouts are drawn by the page

Before each frame is taken, the caption on screen is laid out **in the page**, over the app, in the
HUD's tokens (`render-script.ts`):

1. the page measures the caption, the panel it explains (found by the HUD's class and the label a
   rider reads, never by position), the map credit and every other HUD panel;
2. `caption-layout.ts` §`placeCaption` chooses the place. A callout goes a gap outside the panel,
   or outside the panel the reading sits in, and slides toward the middle until it is clear. A lower
   third goes low and centred, and a title goes above the middle. Every place is inside the 5 %
   title-safe area and never over the map credit. A place over another HUD panel is used only when
   the frame has no other;
3. the page draws the caption there, with a leader line and a ring round the panel. Each caption
   fades in and out over half a second, but for a card that ends its scene: the closing card holds
   to the video's last frame. How it looks is in the next section.

The drawn box is then measured again. The render **stops** on any frame where a caption covers the
panel it explains or the map credit, or leaves the title-safe area. It also stops when a callout's
panel is not drawn, for example the standings below 1080p, where the HUD leaves them out, or the ride
controls once they have faded after five seconds without input. Such a video is never written.
`caption-layout.test.ts` sweeps the layout over five frame sizes and the HUD's measured 1080p boxes.

#### How a caption looks, and how scenes join (#3175's review)

`tools/capture/caption-style.ts` is the one table of how captions are drawn. The page is handed it
as data, and `caption-style.test.ts` holds it to what a viewer needs:

- **Sizes, as a share of the frame's height.** A title's heading is 4.6 %, a lower third 4.2 %,
  a callout 3.6 %, and a statement under a heading 3 % or more. No line read in passing is under
  3 %, which is about 2 mm on a phone held sideways. The closing card's credit lines are 2.2 %.
- **One hierarchy.** The title is the logo, one heading on one line, then the platforms line. The
  closing card is the logo, its heading, its statements, then **the project's address in a box**,
  as the call to action, and the map credit under it in the HUD's muted ink. The script and the
  `.srt` still list the address last; only the drawing order differs.
- **Even lines.** A callout or a lower third that wraps is drawn at the least width that keeps its
  line count (`caption-layout.ts` §`balancedWidth`), with `text-wrap: balance` and no hyphenation.
  No caption ends on one word or breaks a word.
- **Lifted off the sky.** A caption has a shadow under it. The leader line, its dot and the ring
  have a dark edge, because a cloud is the same colour as the HUD's ink.
- **Scenes fade through black**, 0.4 seconds each way (`video-script.ts` §`sceneFade`). Every
  scene frames the rider alike, so a hard cut reads as a glitch in one ride. The video opens from
  black, and does not fade out: its last frame is the closing card. No caption is on screen during
  a fade, and `video-script.test.ts` holds the shipped script to that.
- **No scene starts from a stop.** Each is written from 2 seconds or more into its ride.

#### Known in the frames

- **Heights unavailable** shows through the free-ride scene. The capture refuses the terrain archive
  (#3154), so the open world's road is drawn level and the HUD says so. Hiding a true notice would
  show the product as it is not, so the scene keeps it.
  [#3173](https://github.com/openzigs/onyourleft/issues/3173) gives the capture a local terrain
  archive; #3175 left it there.
- **Single frames with no world drawn.** A capture of `route-hud` at 5 fps, from `main` before this
  change, has three frames in 200 where the world is not drawn: the sky is the page's background.
  This is a capture-mode defect from #3152:
  [#3172](https://github.com/openzigs/onyourleft/issues/3172).

## Film shots: a camera of its own, to a 4K master (#4937)

```sh
pnpm --filter @onyourleft/web run capture -- --shot park-wide --archive /path/to/basemap.pmtiles
pnpm --filter @onyourleft/web run capture -- --shot climb-ride-screen
```

Each writes one shot of the demo film to `apps/web/capture/dist/<shot>-3840x2160-30fps.mov`: ProRes
422 HQ, ten bits a channel, BT.709, no sound, for an editor to cut and grade. The shots are data, in
[`tools/capture/scripts/film.ts`](../apps/web/tools/capture/scripts/film.ts). One with a `camera` is a
**film shot**, the world alone from that camera. One without is a **feature scene**, the real ride
screen with every panel on it, and the render stops if a panel is missing. One with `picker` is of the
setup before the ride, with one control being moved.

| Shot | What it is |
|---|---|
| `park-wide`, `park-side`, `park-front` | the opening (#4962), in the park in autumn: 6 s through a long lens as the rider comes up the bend; 4 s beside the wheels; 5 s of chest and face at 85 mm |
| `park-plate` | 14 s of the park with nobody riding and the camera still, out of focus, to stand a presenter in front of |
| `park-front-plate` | `park-front` with the rider and her shadow left out, for a figure drawn elsewhere (#4971) |
| `park-plate-low` | 2 s with the camera still 0.47 m up, looking a little down across the road to its edge and the grass, for a close-up (#4971) |
| `park-bare` | the side shot again on 1 March, with the trees bare |
| `climb-ride-screen` | the climb, on the ride screen |
| `pacer-choose`, `pacer-gap` | the pace being set on the picker; then held, lost by about two seconds, and caught again, in the park |
| `group-strength`, `group-ride` | in the park: the draft strength being set on the room panel; then up to three riders' wheels, two more joining from behind, and the one on the front pulling off to the back |

| Option | Values | Default |
|---|---|---|
| `--shot` | a name in `scripts/film.ts` | required |
| `--seconds` | how much of the shot, from its opening, in whole seconds | all of it |
| `--fps` | `24` or `30` | `30`, the film's own |
| `--size` | `WIDTHxHEIGHT`, each a multiple of four | `3840x2160` |
| `--moments` | moments of the open shutter in each frame | `16` |
| `--lens-draws` | places on the lens each moment is seen from | `4` |
| `--archive` | a local copy of the basemap archive, for a shot whose scene rides a mapped route: all of them but `climb-ride-screen` | none |
| `--out` | a directory | `apps/web/capture/dist` |

Test small: `--size 1280x720 --moments 4 --seconds 2`. A small render is laid out as a page of its
own size; from 2560 wide the page is half the picture's size and drawn twice as fine.

**The rider** in every shot, the ride screens as well, is the app's woman rider in the green kit
(`film-args.ts` §`FILM_RIDER`). No shot has a field for it, so none can leave her out. The tool
chooses her in Settings, and stops on a frame whose rider is anyone else. In a shot with a camera of
its own she looks up the road and smiles (`src/game/film-pose.ts`); a ride keeps the pose it has.

**Her colours in a film shot** (#4971, `src/game/film-kit.ts`) are the film's own: a darker green
jersey with white cuffs, a white helmet with a green band round its lower edge, and a green bicycle.
They are painted over the app's own models and maps. A shot of the ride screen is a picture of the
app, so she is as the app draws her in it.

**A plate to lay a figure over.** `riderLeftOut` on a camera leaves the rider, and so her shadow, out
of the picture, and the ride goes on under it. `park-front-plate` is `park-front` for a figure whose
helmet is 1.52 m from the road and not 1.76 m: a tenth nearer, and 0.2 m lower with its aim, which
puts the top of that helmet where hers is in the picture. The figure is lit by what the tool prints
of every film shot, once where nothing changes and otherwise for the first frame and the last:

- the camera's height; how far off the place it looks at is and how high; how far it tilts;
- the lens, in millimetres and by the f-number, and how many degrees it takes in, across and down;
- where it is from the rider if it rides along, ahead or behind and to one side, or that it does not;
- how high the sun is, and how far round it is from where the camera looks, to the right or the left
  (180° is behind the camera);
- the rider's speed.

Nothing in this list says where on the map the shot is. The line the tool prints above the list does say
how far along the route the rider went.

**The group ride** is a script (`src/game/capture-room.ts`), in the capture build alone. Nobody is
in the room, no instance is asked and nothing is sent. The scene says how far up or down the road
from the rider each of the others is, second by second. The draft is then worked out from those gaps
by the same code a real room uses, at the strength set on the panel, so the *Draft* reading is never
typed in. ⚠️ Three things to know when cutting it:

- A room has no map (ADR 0116), so the park around it is the app's own planting of that route and the
  small map shows only the line. The film shots of the park are drawn from the map.
- A group ride publishes nobody's name, so nobody is named on screen, in the film or in the app.
- It is kinder than a real room. A real one sends its riders once a second, and the app carries them on
  between two frames and eases what the next one corrects, so one who brakes or sprints can be a metre
  or so out for up to a second. These are placed at every instant, so there is nothing to correct.

**Light.** The shots of the park are in `golden` light (#4962, `src/game/film-light.ts`), which no
rider is offered: a warm sun 12° to 20° up, a blue sky away from it with low, lit clouds of the
film's own, light haze, and leaves the sun comes through. The far hills are left out of it. A shot
gives the sun's height and its bearing by the compass, `sky: { golden: { elevationDegrees,
bearingDegrees } }`. Put it behind the rider or to one side: from behind the camera it is flat. The
sky is blue from about 75° either side of the sun, and cream at it. Any other `sky` is one of the
four the setup offers: `clear`, `overcast`, `rain` or `dusk`. A shot of the ride screen has one of
those, because it is a picture of the app. Its camera has `stops`, how much lighter the frame is
than the ride is drawn; it is applied before the tone mapping, so it moves a sky without flattening
it. The tool says of every film shot what share of the worst frame is at the top of the master's
range, nothing or however little: a graded sky needs it to be nothing, and under 0.01 % is a lamp's
bulb. A shot of the ride screen is not measured, and nothing is said of it. `dusk` is the one low
sun a rider has: 8° up and warm. The stored light of a built-in route allows it, but only in part:
the sky's shade and the light off the ground are the stored ones, and the sun's own shade, which is
stored for the clear day's sun alone, is worked out as the ride is drawn and reaches only as far as
it does in the app. Between the clear day's high sun and dusk there is only `golden`.

**The day.** `on: { month, day }` is the day the shot is ridden, and so its trees: 21 October for
the autumn, which is before the park's Halloween decorations go up on the 24th, and 1 March for bare
trees with almost no snow. A shot without one is on the capture's own day in June.

**Film quality** takes nothing from a rider: it is in the capture build alone.

- **With any film camera**, whatever the light: every tree and bush is its finest model at any
  distance, and is drawn even where the camera does not see it, because its shade may be; the sun's
  own shade, as below, in place of the ride's softer one; light through the leaves; textures sharp
  into the distance; the rider looking up the road and smiling, in the film's colours; and a frame
  that is many draws averaged, which is the motion blur, the lens and the smooth edges.
- **With `golden` light only**: the sky, the haze, and the sun where the shot puts it; no far hills;
  no side road that is all further than 150 m from the camera, because the haze made a bright blue
  streak of one; and the bushes that keep their leaves taken down towards olive, beside trees that
  have turned.
- **As a ride draws them, in either:** buildings and people. A mapped building has its doors, frames
  and ledges within 150 m of the rider and is plain walls and a roof past that, and the six nearest
  downtown fronts are modelled; a film shot does not reach further, though the finer drawing exists.
  The rider and her bicycle are already the app's finest, and there is no finer one to use. In a
  group the two nearest others are drawn as finely, and the rest are the simple ones: that is a limit
  on how many and not a missing model.

The sun's shade is a map of the whole scene, drawn again for each moment of the shutter from another
place on the sun: 4 cm a texel for 165 m around what the shot is of, and 4 mm for 8 m around it.
Software drawing takes no texture so large, and has a map of half the size.

**A camera** is a list of keys, each saying where the eye and the target are at a share of the shot.
A place is in metres: along the road from the rider, across it from their line (their right is more)
and up from the road; or, `from: 'road'`, at a distance along the route, where the camera stands
still and the rider passes. The path is a smooth line through the keys, taken `linear`, `in`, `out`
or `in-out`. The lens is a length in millimetres on a 36 mm wide frame, and an f-number if what is
not at the target should be out of focus. In a shot that shows the rider whole, her helmet and tyres
stay inside the middle 74 % of the picture's height, so that it can be cut to 2.39 : 1 (#4983,
`film-shots.test.ts`). A shot that looks back sets `behindMetres`, because a ride
builds only 60 m of road behind the rider. The park's own trees, bushes, lamps and benches stay as far
back as that too, and so do the paths (#4974): a ride lets go of them 50 m behind the rider, or sooner.
The guard rails and marker posts (40 m), the start and finish (30 m) and a sports pitch's lines
(150 m) go where a ride's do, and no lamp or bench is put in a rail's place (#4983). Ahead of the rider
a tree that starts nearer than the end of the view fades in as on a ride, by how far it is from the
rider and not from the camera; behind the rider every tree is whole. ⚠️ Set it past where the road goes out of the picture: at the end of it
trees leave one by one, and `film-shots.test.ts` fails a shot that sees that. The camera already stands at its opening for the three
seconds before the shot, so that the soft shade the app works out around it is finished when the shot
opens (#4971): put there on the first frame, it had that shade coming in over the first second or two.

**A frame** is `moments × lens-draws` whole draws averaged (`three-renderer.ts` §`FilmGate`). The
ride is really moved on between moments, spread over the first half of the frame's time, which is a
film camera's shutter. Nothing is estimated from one picture, so there are no torn edges. The average
is of light and not of the encoded numbers, after the tone mapping, and it is read off the GPU at
sixteen bits a channel. ⚠️ A feature scene is a screenshot, so its master is ten bits holding a
picture that had eight, and it has no motion blur.

**It stops** on whatever stops a capture, on a rider who is not the film's, and on a camera in the ground, in a building,
close enough to one or to a rider to cut it open, or inside a tree, bush, wall or post. So does a
`road` place on road that is not built as the shot opens. ⚠️ It cannot tell a good shot from a bad
one. The plants were made to be seen from the ride camera, so look at every new shot, and move a
camera that shows one as flat.

**Why 30.** The park shot of #4937 was rendered at 24 and at 30, and stills and frame-to-frame
differences compared. The film cuts to ride screens whose road and numbers move, and it is watched
mostly on screens that refresh 60 times a second: 30 shows each frame for two refreshes, where 24
shows them for two and three in turn, which is a judder on a steady tracking shot. The picture also
moves about a tenth less from one frame to the next. It costs a quarter more frames.

**How long it takes**, in seconds of rendering for each second of film at 30 fps and the defaults,
on one Mac on 2026-12-26 and 27:

| | 1280 × 720 | 3840 × 2160 |
|---|---|---|
| a shot in `golden` light | 22 to 40; 52 to 92 with another program drawing on the same GPU | 147 |
| a shot of the ride screen | 1 to 4 | 24 |

Switched off one at a time, on a framing of the opening that took 38 at 1280 × 720: the shade is 28
of them, every tree at its finest 12 (most of it in the shade), sharper distant textures 4, and
light through the leaves too little to measure. The shares overlap, so they do not add up.

A master is 90 to 100 MB a second at 3840 × 2160. Run it
twice on one machine and the frames are the same; two machines' may differ in the last bits. On a
Mac the GPU draws it. Anywhere else it is Chromium's software drawing, which has not been timed.

⚠️ **The credit.** A film shot of a mapped route has no ride screen, and so no map credit in its
pixels. The film that uses it must show **© OpenStreetMap contributors** itself. The pacer and the
group ride have the ride screen's own credit: keep it in the picture, or show it in the film. The
tool says which when it finishes. Never commit a rendered shot. A capture paints no street's name on
a route's road.

None of this is in a product build: `capture-stays-out.ts` fails one that carries the shot's key,
the averaging programs' names, the film sun's or the scripted room's id, as it does for the scenes.

## Tutorials: the app's own menus, with a voice (#5009)

A tutorial (epic [#5008](https://github.com/openzigs/onyourleft/issues/5008)) is made from one script
by one command:

```sh
export OYL_VOICE_HOME=<the voice's directory>
export OYL_FOOTAGE_HOME=<the film footage's directory>   # only for a script that shows the host
pnpm --filter @onyourleft/web run tutorial -- --script connect
```

`connect` is tutorial 1, *Connect your trainer and sensors* (#5010), and the look of all of them.
`first-ride`, `no-power`, `ride-screen` and `workouts` are tutorials 2, 3, 4 and 6 (#5011). Each
script's words are the maintainer's approved ones, and a test beside it holds them.

This builds the app into `apps/web/capture/dist/app` and writes to
`apps/web/capture/dist/tutorials`:

| File | What it is |
|---|---|
| `connect-tablet-30fps.mp4` | the finished video: H.264 at 1920×1080, the voice at −16 LUFS, captions in the picture |
| `….srt` | the captions |
| `….transcript.txt` | everything that is said, by chapter |
| `….chapters.txt` | the chapters, for a video's description |
| `….about.json` | its title, length and shape, the app it was made from, and the credits its description must carry |
| `….sheet.jpg` | one frame of every step, for looking it over |

The app's version and commit are in the video's own comment too, with `-dirty` where the tree had
changes: make a tutorial that is to be published from a clean checkout. Never commit a video.

| Option | Values | Default |
|---|---|---|
| `--script` | a script's name in `tutorial/tutorial-args.ts` §`TUTORIALS` | none: required |
| `--shape` | `tablet`, sideways, 1920×1080; `phone`, upright, 1080×1920 | `tablet` |
| `--fps` | whole frames a second, 1 to 60; 5 is enough to look a script over | `30` |
| `--out` | a directory | `apps/web/capture/dist/tutorials` |

The 55 seconds of `sample` took 7 minutes at 30 fps on one Mac on 2026-12-28. Nothing is played
aloud. It needs `ffmpeg` with `libx264`, the pinned Chromium, and the voice (below).

### Write a script

A script is a file in `apps/web/tools/capture/tutorial/scripts/`, listed in `TUTORIALS`.
`scripts/sample.ts` tries everything there is and is not a tutorial. A script is scenes, and a scene
is steps:

```ts
{
  id: 'pair',
  chapter: 'Pair your trainer',
  open: '#/devices',
  steps: [
    {
      say: ['Tap Pair a smart trainer.'],
      look: { at: { button: 'Pair a smart trainer', nth: 1 } },
      tap: { button: 'Pair a smart trainer', nth: 1 },
    },
    { look: 'whole', seconds: 2 },
  ],
}
```

- **A step** says its lines, then does one thing, then waits long enough to see it. Nothing is timed
  by hand: each line is spoken first, and the picture waits for as long as it takes to say.
- **`say`**: each line is one caption, 90 characters at most.
- **`look`** brings the picture nearer to a control and puts a ring round it, until `look: 'whole'`
  or a scene that opens a screen. `zoom` is 1 to 3; it goes no nearer than leaves the control room.
- **`tap`**, **`type`** (`{ into, text }`, over what the box holds) and **`scroll`** (to a control)
  are real touches, key presses and scrolls. `seconds` is the least a step takes.
- **`choose`** (`{ from, option }`) touches a list and leaves the choice with exactly those words in
  it. The list a browser opens is a window of the browser's, so it is never in the picture.
- **A control** is named by the exact words on it: `button`, `link`, `field` (its label), `heading`
  or `text`, with `nth`, from 0, where two have the same words. `css` is for a part with none.
- **`open`** is the screen's address. On a phone Settings opens on its list, so name the group:
  `#/settings/selected/you`. A scene without `open` goes on from the last.
- **`bluetooth`** changes the made-up devices: see below.
- **`look: { at, and }`** puts one ring round two controls side by side.
- **`paired: ['trainer', 'strap']`**, beside `open`, is which made-up devices are already paired when
  the screen opens. They are paired and forgotten by the app's own buttons, off the film.
- **`before`**, beside `open`, is what is done off the film before the screen opens, after the devices
  are paired: a list of screens opened (`open`), controls used (`tap`, `type`, `choose`) and
  `bluetooth` changes, each with the whole `seconds` of the app's clock to let run after it, up to an
  hour. So a scene can start 20 minutes into a ride, or at the end of a workout.
- **`apart: true`**, beside `open`, films the scene on a visit of its own. Nothing done in it is in
  any other scene, so a finished ride can be shown before the first has been ridden.
- **`app: 'phone'`**, beside `open`, films the screen in the phone's app instead of a browser's, on a
  page of its own (`tutorial/phone-app.ts`). There is no phone behind it: what the app asks the phone
  is never answered, so a scene goes as far as Android's own question and no further.
- **`step: 1`**, beside `chapter`, shows that number and the chapter's name in the corner until the
  next chapter.
- **`ride: { capture, from }`**, in place of `open`, films a capture scene's ride (above) from that
  many seconds in. A ride on the map is refused, and so is `bluetooth` in a ride. `screen` in it is
  what the rider chose in Settings, Ride screen (`capture-device.ts` §`CaptureRideScreen`), and
  `larger: true` films it on a larger tablet, 1536 pixels of page across: a panel tucks away only on
  a page taller than the usual one.

The render stops, naming the scene, on a control that is not there, is there twice, or is out of the
picture or under something, so a tutorial whose button was renamed is not made. It also stops on an
error in the app, a caption with no room, chapters YouTube would not read (three or more, each ten
seconds or longer, the first at 0:00), and five minutes.

### The cards: what is not the app

A step's `card` is drawn over the app while the step lasts (`tutorial/tutorial-cards.ts`). ⚠️ It is
the look every tutorial shares: change it there, and make the videos again, never in one script.

| `kind` | What it draws |
|---|---|
| `clip` | the host, from the film's footage: see "The host" |
| `title` | the logo and the tutorial's title |
| `devices`, with `names` | our own drawing of the list a browser or a phone opens |
| `panel`, `as` a `phone` or a `window` | a drawing of another screen: a system's question, another app. `toggle` is a switch on it, pressed by its name |
| `marks`, with `items` | names in a row, each ticked, crossed or not yet marked |
| `next`, with `title` | the closing card, which names the next video and credits the host |
| `end` | the closing card of a set's last video: the credits, and no next one |

A card fades in over what was there; on the video's first frame it is whole, as nothing was. One that
follows another of its kind changes at once, as a screen does. A drawing says *Drawing* on it and
copies no real window, app or logo.

⚠️ A scene's first card comes in over the screen that scene opens. To bring one in over the screen
before, leave out its scene's `open`, as `connect`'s title does. A step with a `card` has no `look`:
put it in the step after.

**`press`** touches the part of the step's card with exactly those words. A `devices` card comes in
the step after the tap on *Pair*. The app is then really waiting for a device, and goes on when
`press` chooses one by its name, or `'Close'` chooses none.

**Words.** `video` is the tutorial's number in the epic's table. *AI* and *instance* are refused, as
in the feature tour, but for videos 16 (both) and 17 (*instance*), which are about them
(`tutorial-script.ts` §`MAY_NAME`). *Chrome*, *Edge*, *Safari* and *Firefox* are refused but for
video 1, which says which of them can pair. Trademarks and other apps' names are refused in all of
them. A card's words are held to the same rules.

### The trainer and strap that are not there

`Demo trainer` and `Demo strap` are the sensors package's scripted Bluetooth
(`@onyourleft/sensors/web-bluetooth/testing`) put where `navigator.bluetooth` is, before the app
starts (`tutorial/radio-bench.ts`). Everything above that is the app's own, so the words on the
screen are what a rider would read. A step sets either:

| State | What happens |
|---|---|
| `ready` | it pairs, connects and sends readings: how both start |
| `not-listed` | the browser's list closes with nothing chosen |
| `blocked` | the browser will not let the app look for devices |
| `refused` | it is chosen, and the connection does not come up |
| `held` (trainer) | it connects and sends power, and another app has control of it |
| `lost` | its link drops, and stays down until it is `ready` |

`bluetooth` also takes `radio`, `on` or `off`, which is Bluetooth itself, and `legs`, how the rider on
the trainer pedals: `steady`, as they start; `slow`, too slow for a held target, so the app eases it;
or `still`, not pedalling, when the trainer stays connected and sends nothing. Once the app has the
trainer hold a target, the power it sends is that target's.

⚠️ The browser's own list of devices is a window of the browser's and not of the page, so it is never
in the picture: a tap on *Pair* picks the device at once, unless the next step draws a `devices` card.

They are in no build of the app. The tool hands them to the browser as text, and
`capture-stays-out.ts` fails a build that carries `oyl-capture-radio:`, which begins their ids.

### The voice

The film's voice, spoken on the machine by `tutorial/voice/narrate.py`: Kokoro v1.0 through
`kokoro-onnx`, 60 % `bf_emma` and 40 % `bf_isabella`, British English, in the livelier delivery
chosen for the film. The same line is the same sound on every run. Its directory is not in the
repository, and must hold:

- `.venv/`, a Python environment with exactly `kokoro-onnx` 0.6.1, `onnxruntime` 1.32.0 and `numpy`
  2.5.5;
- `model/`, with `kokoro-v1.0.onnx` and `voices-v1.0.bin` from the `kokoro-onnx` project's
  `model-files-v1.0` release.

`narrate.py` stops on any other version, or on a model file whose SHA-256 is not the one it names.
⚠️ Never commit the model: it is 325 MB.

| Part | Licence |
|---|---|
| Kokoro-82M, the model and its voices | Apache-2.0, by the model's page, which does not name the voices apart |
| `kokoro-onnx`, `onnxruntime`, `espeakng-loader` | MIT |
| `numpy` | BSD-3-Clause, with parts under 0BSD, MIT, Zlib and CC0-1.0 |
| `phonemizer`, eSpeak NG (which `kokoro-onnx` uses to read English) | GPL-3.0-or-later |

None of these is a dependency of a package here, and none ships: they run on the machine that makes
the video, and only the sound leaves it.

### The host

Zigs is cut from the demo film's finished footage, which is not in the repository. The directory
`OYL_FOOTAGE_HOME` names must hold the clips `tutorial/footage.ts` §`CLIPS` lists: `hello.mov` today.
It is only read, and ⚠️ no part of it is ever committed. No new animation is made for a tutorial.

Her mouth was animated for the film's words. `hello` opens on *"Hi, I'm Zigs."*, so a greeting is
*"Hi, it's Zigs."*, begun 0.9 s into the clip, and the picture goes from her as the line ends.
`scripts/connect.ts` has the two steps to copy. `bye` is the part of the same wave in which her mouth
is closed, there and back for as long as its card is up: nothing is said over it.

⚠️ **She is credited wherever she is seen.** The rig she was made from is CC BY 4.0, and the park
behind her is drawn from OpenStreetMap. The closing card says so, and no caption covers it. The
video's description must too, with the licence's address: the words are in `….about.json`.

### How it is filmed

`tutorial/render-tutorial.ts` films one visit to the built app, on the stepped clock above, with
capture's made-up route and rider weight already in it. After each frame that did something it waits
until the app has read what it needed and stopped changing. A zoom is a screenshot of part of the
page drawn larger, so its words stay sharp and the app is never laid out again. The same script
shows the same words, numbers and places on every frame of every run; some edges may be drawn a
shade differently.

Not made yet: picking a file, and a screen that needs a server. `browser/tutorial.browser.spec.ts`,
`browser/tutorial-cards.browser.spec.ts` and `browser/tutorial-scenes.browser.spec.ts` film short
scripts in the browser gate, with no voice, no ride and no video file.
