# ADR 0118: A built-in route's light, worked out offline from map data and shipped with the app under the ODbL

- **Status**: **Accepted, 2026-12-24**, by the owner, with each of D-7's four questions answered as
  recommended ([ruling](https://github.com/openzigs/onyourleft/issues/4641#issuecomment-8051658594)):
  shipped under the ODbL, committed, the Central Park loop first once
  [#4645](https://github.com/openzigs/onyourleft/issues/4645) has settled its planting and the other
  nine as each is finished, and no cut in size. [#4641](https://github.com/openzigs/onyourleft/issues/4641)'s
  pull request commits no light: the loop's files follow #4645
- **Date**: 2026-12-24
- **Deciders**: **the owner**, for every question in D-7. **The author** wrote the wording and every
  reading marked *author's reading*, which is a reading of the licence and not a legal opinion
- **Issue**: [#4641](https://github.com/openzigs/onyourleft/issues/4641), of the epic
  [#4637](https://github.com/openzigs/onyourleft/issues/4637)
- **Number**: **0118**. On 2026-12-24 `main` held ADRs up to 0117 and no open pull request added a
  higher one
- **Extends**, for the light files of D-1 only:
  - [ADR 0112](0112-preset-routes-on-famous-us-roads-shipped-in-the-app-under-odbl.md) **D-1** and
    **D-2.2**: *"No corridor is shipped"*. None is, but a file worked out from one would be
  - ADR 0112 **D-6.2**, on where `ODbL-1.0` is admitted
- **Answers** [ADR 0117](0117-the-realistic-worlds-clear-day-light-its-grade-and-shade-made-on-the-device.md)
  D-5.6, which lets a built-in route read its shade from a file and leaves *"whether such a file is a
  derived database under the ODbL"* to #4641
- **Leaves standing**: [ADR 0054](0054-towns-from-real-map-data.md) D-3.5. Nothing in a rider's own
  corridor store leaves the device, and the command never reads that store.
  [ADR 0056](0056-the-demos-shipped-map-under-odbl.md) is untouched. **Trainer control is
  untouched**: nothing here is read by anything that commands a trainer

## Context

`light:bake` (`apps/web/tools/light/`) rides a built-in route the way the app draws it and has
Blender work out how much of the sun and the sky each place receives, and how much light comes back
off the walls and the leaves. It writes that as small files, one for each 512 metre block of land
beside the road.

What the app draws beside a built-in route comes from OpenStreetMap: its buildings, water, woods and
footways are read from the published archive (ADR 0054 D-2). So the light is worked out from
OpenStreetMap's data. The files hold no outline, no name and no identifier, but a building's shade
says roughly where the building is, and one plane records which two metre cells held a plant.

What the accepted ADRs already settle:

| ADR | What it says | What it settles here |
|---|---|---|
| [0012](0012-data-licence.md) D-3 to D-6 | OpenStreetMap-derived data is ODbL and is kept apart from the project's own | The files' licence, if they are a derived database |
| [0032](0032-external-data-for-the-game-world.md) D-5 | A drawn frame is a Produced Work | A picture of a ride with this light owes the credit it already carries |
| 0054 D-3 | The corridor kept on a device is a Derivative Database and never leaves it | Nothing here: the command reads the archive, not a device |
| 0056 | The demo may ship a corridor under the ODbL, never committed | That one build, and no other |
| [0064](0064-built-in-lap-race-circuits-shipped-in-the-app-under-odbl.md), [0065](0065-built-in-delivery-levels-shipped-in-the-app-under-odbl.md), 0112 | Named OpenStreetMap-derived files may be committed and shipped under the ODbL | Those files only: each says *"nothing else"* |

**No ADR accepted before this one covers light files**, so #4641's pull request carries the command and the loader
and no light.

## Decision

### D-1 — What would be shipped

For a built-in preset route, the files `light:bake` writes and nothing else:

1. the light blocks, `public/light/<route>/<x>_<z>.<digest>.light`, in the format
   `apps/web/src/game/light-file.ts` documents: shade from the sun, shade from the sky and one
   bounce as shares, the ground's height to 0.1 m, and which two metre cells held a plant;
2. the index of them, `src/game/light-data/<route>.json`;
3. a notice, `LICENCE.txt`, beside the blocks.

No outline, name, address, OpenStreetMap identifier, rider's route or device time is in any of them.

### D-2 — They are treated as a Derivative Database

*Author's reading.* Shade is a transformation of the buildings' and woods' places, the files are a
collection a program looks places up in, and some of those places can be read back out of them. They
could be argued to be a Produced Work, as a picture is. The stricter reading costs little, because
everything it asks for is already how the presets ship, and the looser one would have to be right.

### D-3 — What the ODbL then asks, and where it is met

- **§4.2 b and §4.4 a.i, the licence and its notice**: ODbL 1.0, named in each index and in the
  `LICENCE.txt` beside the blocks, which is copied to `public/licences/` as the presets' is.
- **§4.3, attribution**: a ride on a preset already shows `© OpenStreetMap contributors` for its
  whole length in every world (ADR 0112 D-5.3), and the credits screen's *Map data* entry would name
  the light files.
- **§4.6 a, the database offered whole**: the files are in every build and, under D-4, in the
  repository. The notice also names the command that makes them.
- **§4.4 d, nothing incompatible added**: the ground's heights are the preset's own, from USGS 3DEP,
  public domain. The models that cast the shade are CC0 or CC BY 4.0, and the files hold a model's
  shade and none of the model.

### D-4 — Where they would live

Committed, at those two paths of `apps/web`, listed in `ASSETS.toml` with a digest each, with
`ODbL-1.0` admitted at them. Never under `packages/`.

### D-5 — Size

They count against the realistic world's build ceiling (`realistic-budget.ts`
§`REALISTIC_BUILD_BYTES`), which this ADR does not raise. The Central Park loop came to **667,109
bytes** for 9,771 m, which is 68,272 a kilometre. The ten built-in routes are 317 km, so all ten
project to **21.6 MB**, in the 49.9 MB that is left. Mountain routes hold fewer buildings and may
come out smaller; none has been measured whole.

The repository's history keeps every version. A route lit again after its planting changes adds its
size again.

### D-6 — Tests

A test or a browser gate that draws with stored light uses light made up in the test, as ADR 0112
D-6.4 has it for the routes.

### D-7 — Questions for the owner

1. **May the light files be shipped, as a Derivative Database under the ODbL (D-2, D-3)?**
   *Recommendation: yes.* The notice, the credit and the offer all exist for the presets.
2. **Committed, or made when a release is built and never committed?** *Recommendation: committed*
   (D-4). CI has no Blender, and the release would otherwise depend on one machine. The cost is the
   repository growing by up to 21.6 MB, and by a route's size each time it is lit again.
3. **Which routes, and when?** *Recommendation: the Central Park loop once
   [#4645](https://github.com/openzigs/onyourleft/issues/4645) has settled its planting, then the
   other nine as each is composed.* Light made before that is thrown away: a ride whose plants are
   not the ones it was made for draws the device's light.
4. **If all ten are too much for the download, which way down?** *Recommendation: none is needed at
   21.6 MB.* If it is, the options in order of what they cost the picture: a narrower band, 112 m
   from the road and not 160 m, which measured 480,962 bytes for the loop (28 % less); fewer routes;
   or fetching a route's light when it is first ridden, which needs the network and is a new
   request (`no-network.test.ts`).

## Consequences

- **Accepted as recommended**, a follow-up commits the loop's files, admits the paths in the asset
  checks, adds the credits entry and moves `docs/odbl.md`'s section from *proposed* to *shipped*.
- **Refused**, the command still works on a maintainer's machine, every ride keeps the light the
  device works out, and the loader can be removed or left with nothing to load.

## What would make this ADR wrong

- Legal advice that such files are a Produced Work: then D-3 asks for more than is owed, which is
  harmless.
- A route whose light is far larger than the loop's, so that D-5's projection fails: then question 4.

## Amendments

Appended under [ADR 0013](0013-adr-amendments.md). Nothing above this line has been edited.

- **2026-12-24** — **D-1 item 1's list of what a light block holds is short by two marks**, since
  [#4845](https://github.com/openzigs/onyourleft/issues/4845) and before any file was committed. *"Which
  two metre cells held a plant"* is now a mark in the cell of each plant **and of each house the app
  places itself**, which is no building of the map; and each 64 metre square carries **one sixteen-bit
  number for the mapped buildings near and tall enough to shade it**, so that a ride among other
  buildings draws the device's light and not the old ones' shade
  (`apps/web/src/game/light-witness.ts`). That number is the sum of hashes, and no place, outline,
  height or count can be read back from it. *Context*'s sentence that one plane records which cells
  held a plant is short by the same houses. D-1's last sentence stands: no outline, name, address,
  OpenStreetMap identifier, rider's route or device time is in a file. So does the rest of the
  decision. It costs about 1.6 KB over the Central Park loop.
- **2026-12-25** — **What is planted beside a built-in route is published under the ODbL 1.0 too**, by
  the owner's ruling of this date for [#4645](https://github.com/openzigs/onyourleft/issues/4645):
  Central Park's planting file now, and those of the other nine built-in routes later, each as it is
  finished. This ADR covered the light files of D-1 only. A planting file is
  `apps/web/src/game/composed/data/<route>.json`: rows of plants and furniture as distances along the
  route, set and changed after looking at pictures drawn over the map. It is committed, and D-3 and
  D-4 are met for it as for the presets: the licence, its notice and the `© OpenStreetMap contributors`
  credit inside each file, `LICENCE-ODbL.txt` beside them and in `public/licences/`, the credit a ride
  on a preset already shows, and `ODbL-1.0` admitted at that one directory with each file's digest in
  `ASSETS.toml`. The app's code stays `AGPL-3.0-or-later`. `docs/odbl.md` says what a file holds and
  what it owes the map.
- **2026-12-25** — **A route's light comes in two sets**, one worked out with its trees in leaf and one
  with them bare, by the owner's ruling of this date for the Central Park loop
  ([#4846](https://github.com/openzigs/onyourleft/issues/4846)): since
  [#4860](https://github.com/openzigs/onyourleft/issues/4860) a broadleaf stands bare in winter, and light
  worked out under leaves is wrong there. So D-1 item 2's one index is two,
  `src/game/light-data/<route>.leaf.json` and `<route>.bare.json`, each naming its trees and what it was
  made from; both sets' blocks are at D-1 item 1's path. D-3's notice is one text for every route's
  files, `public/licences/light-ODbL.txt`, copied beside them as `LICENCE.txt`. **D-5's figure has
  drifted**: with the planting of [#4645](https://github.com/openzigs/onyourleft/issues/4645) the loop's
  light measures 1,014,982 bytes in leaf and 929,238 bare, 103,874 and 95,099 a kilometre, against the
  68,272 of D-5. One set for each of the ten routes at that rate is 32.9 MB, in the 49.7 MB that is left;
  two sets for each would be 63.1 MB, and would not fit. The ruling is for the loop alone, and D-5's
  ceiling is not raised. D-7's question 4 has the ways down, for whoever lights the other nine.
- **2026-12-25** — **The Central Park loop's light is committed**, both sets, by
  [#4846](https://github.com/openzigs/onyourleft/issues/4846), at D-1's paths as the entry above has
  them, each file in `ASSETS.toml` with its digest. `ASSET004` admits `ODbL-1.0` there for a route's
  indexes, its `.light` files and its `LICENCE.txt`, and for nothing else there. The files are 1,012,634
  bytes in leaf and 926,127 bare, 103,634 and 94,780 a kilometre, which replace that entry's figures:
  the light was made again once every plant stood on the ground the light is laid on. Of the 49.7 MB
  left under the build ceiling it takes 1.9. One set for each of the ten routes would be 32.9 MB, and
  two for each 62.9, which would still not fit.
- **2026-12-26** — **The light files are left out of what the app keeps for offline**
  ([#4907](https://github.com/openzigs/onyourleft/issues/4907)), which this ADR did not say. The service
  worker's precache holds everything a build ships but a short list, and `light/` has been on that list
  since [#4641](https://github.com/openzigs/onyourleft/issues/4641)
  (`apps/web/tools/precache/precache.ts`). So the web app does not download a route's light when it is
  installed, D-5's bytes are no part of that download, and a ride with no network draws the light the
  device works out, as on every route that has none. The indexes are in the app's own code and are kept.
  An installed app from a store carries the files in its package. Nothing in the decision changes.
