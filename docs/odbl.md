# OpenStreetMap data and the ODbL: what this project owes, and what it does not trigger

On Your Left draws two things from OpenStreetMap data: the **ride map** (vector tiles from a
Protomaps basemap archive, [ADR 0010](adr/0010-map-tiles-and-routing.md) and
[ADR 0012](adr/0012-data-licence.md)), and, once [ADR 0054](adr/0054-towns-from-real-map-data.md) is built
([#1540](https://github.com/openzigs/onyourleft/issues/1540); until then the realistic world's
towns are procedural and the corridor is read but not yet drawn), the **towns in the realistic
world**, from the same archive. OpenStreetMap's data is published under
the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) (ODbL). This page
records what that licence asks of the project, where each obligation is met, and which obligations
the project deliberately does not trigger, with the exact condition that would trigger them.

It is a summary. The decisions are ADR 0012 D-5, ADR 0032 D-5 and ADR 0054 D-3, and, for the demo
build, [ADR 0056](adr/0056-the-demos-shipped-map-under-odbl.md); where this page and an ADR
disagree, the ADR wins.

## What is held, where, and under what licence

- **Map tiles** are fetched from the configured archive and drawn. They are not kept as records.
- **The world corridor store** ([#1545](https://github.com/openzigs/onyourleft/issues/1545),
  ADR 0054 D-3). Per (owner, route), on the rider's device only, in its own IndexedDB object store in
  `packages/store` (`WorldCorridorRecord`): building footprints with `kind`, `height` and
  `min_height`, and, from #1789, the twelve building fields of ADR 0054's 2026-11-01 amendment
  (building type, levels, roof levels, roof shape, orientation and direction, wall and roof colour
  as palette indices, wall and roof material, start year and landmark flag, each `null` where the
  archive carries none); land-use and water polygons with `kind`; footway lines with `kind` and
  `kind_detail`; street lines with `kind`, `kind_detail` and whether each is a bridge or a tunnel
  (#1565, ADR 0054's 2026-10-22 amendment); place points with `kind`, `kind_detail` and
  `population_rank` (ADR 0055); and which tiles were read and when. No OSM identifier, no name and
  no address.
  Every record carries `licence: 'ODbL-1.0'`: the store is treated as a **Derivative Database** of
  OpenStreetMap (D-3.2). It is droppable without loss and is erased with its route and by the device
  erase (D-3.4).

## The attribution obligation (ODbL §4.3), and where it is met

A frame drawn from map data is treated as a **Produced Work** (ADR 0032 D-5, ADR 0054 D-3.6), and
§4.3 asks for a notice wherever it is shown. The rule:

- **The ride map** shows `© OpenStreetMap contributors` beside the map whenever a map is drawn
  (ADR 0012 D-5). The string is `apps/web/src/map/basemap.ts` §`OSM_ATTRIBUTION`, and every surface
  uses that constant, never a copy. Since #1975 the same line goes on to credit ESA WorldCover
  (CC BY 4.0, `§WORLDCOVER_ATTRIBUTION`), whose derived `landcover` layer the archive carries and
  the app does not draw; OpenStreetMap stays first.
- **The ride screen** shows the same line, small, in the HUD's actions panel, **for the whole ride**
  whenever the ride's world was given map data when it started (`GameView.tsx`, #1552). It is keyed
  on the corridor the ride started with, never on "the realistic world is chosen" and never on what
  is in frame: the notice is for the work. Since #2293 it has a second key: a ride on a **built-in
  circuit** shows it for the whole ride in every world, because the road itself is the circuit's
  line (ADR 0064 D-5.3), and since #2362 so does a ride on a **built-in Delivery level**, whose
  line and buildings are its file's (ADR 0065 D-6.5), and since #4335 so does a ride on a
  **built-in preset route**, whose line is its file's (ADR 0112 D-5.3). A ride on the rider's own route drawn wholly from the procedural world (the
  stylised world, no archive, map tiles off, offline with nothing kept, outside coverage, a read
  still running at the press) shows **no** credit, because it owes none and saying otherwise is
  false.
- **The credits screen** (`apps/web/src/views/CreditsView.tsx`) has a *Map data* entry naming
  OpenStreetMap contributors, linking the ODbL 1.0, and carrying ODbL §4.3 a's own example sentence:
  *"Contains information from OpenStreetMap, which is made available here under the Open Database
  License (ODbL)."* Below it, the ESA WorldCover credit and a link to CC BY 4.0 (#1975).
- **An exported course** (`packages/fit/src/route/`) carries the attribution and the licence URL in
  the formats that have somewhere to put them.

## Why share-alike (ODbL §4.4) is not engaged

§4.4 attaches to a Derivative Database that is **Publicly Used**. The world corridor store is a
Derivative Database, and **nothing in it leaves the device** (ADR 0054 D-3.5): not in an activity
export, not in *export everything*, not in instance sync, not in a shared route, not in a ride
write-up's context. So it is never Publicly Used, there is no Derivative Database to offer, and §4.4
and §4.6 (offering the database or the changes) are not engaged. Two tests hold that line:
`apps/web/src/transfer/world-corridor-not-exported.test.ts` runs *export everything* over an account
that holds a corridor and fails on any trace of one in the files, and
`apps/web/src/privacy/world-corridor-never-sent.test.ts` fails if any module that talks to an
instance names the store (a source scan, which its own header says is not a proof).

⚠️ **This rests on one condition alone.** ADR 0012 D-2's other reason (*"there is no OSM-derived
database"*) is false for this store, so the only thing keeping §4.4 off is that the store is never
published. **The day any of the store's records leaves a device** (an instance cache of corridors,
a shared route carrying its corridor, a write-up given footprints, a sync of the store), §4.4 and
§4.6 come back, and that change is a **superseding ADR** that publishes the store under ODbL 1.0
and decides §4.6 a or b, never a code change or a review note.

## The demo's shipped bundle

[ADR 0056](adr/0056-the-demos-shipped-map-under-odbl.md), **Proposed** on 2026-10-24 on the owner's
rulings of that day on [#1643](https://github.com/openzigs/onyourleft/issues/1643). Nothing below is
built until the owner accepts it and the bake script
([#1651](https://github.com/openzigs/onyourleft/issues/1651)) lands; until then the demo rides the
synthetic road and draws no OpenStreetMap data.

- **What is in it.** Per preset route, one file in the demo's build output (`apps/web/demo/dist`,
  gitignored, never committed; a SHA-256 per route may be): the decoded corridor records the
  renderer reads (footprints, land use, water, footways, streets and place points, with the fields
  ADR 0054 D-3.3 lists and no OSM identifier, name or address; ADR 0056's 2026-11-01 amendment),
  the route's line and elevation from a GPX the owner supplies, stripped to latitude, longitude and
  elevation (ADR 0056 D-2, D-7), and the licence, source and notice. No owner, route id or device
  time.
- **Its licence.** It is a Derivative Database that is Publicly Used, so it is offered **under ODbL
  1.0** (§4.4 a.i). Shipping it in a build Publicly Conveys it, so the file carries the licence's
  URI and a notice file sits beside it (§4.2 b and d). The notice is ODbL §4.3 a's example:
  *"Contains information from OpenStreetMap, which is made available here under the Open Database
  License (ODbL)."*
- **Where it is offered (§4.6 a, the entire database).** As the plain file next to the demo, and as
  an asset on a GitHub release. A video made from it names the release asset's URL. A site that
  embeds the demo complies by serving the output unchanged (ADR 0056 D-4).
- **Where attribution is shown.** `© OpenStreetMap contributors` (`basemap.ts` §`OSM_ATTRIBUTION`)
  in the demo frame whenever bundle data is drawn, with the §4.3 notice reachable from the demo, and
  burned into every exported video frame drawn from it (ADR 0056 D-8).
- **CI never bakes OpenStreetMap data.** The demo's browser gate runs on a bundle baked from the
  synthetic corridor fixture, so no test artefact carries an ODbL obligation (ADR 0056 D-9).

⚠️ **The on-device store is unchanged.** ADR 0054 D-3.5 still binds `worldCorridors` whole: nothing
in it leaves the device, the bake never reads it, and the share-alike reasoning in the section above
still holds for it. The bundle is a separate database, made at build time from the archive. Beside
the routing graph, since #2293 the built-in circuits, since #2362 the built-in Delivery levels and
since #4335 the built-in preset routes below, and since #4645 what is planted beside one, it is one
of the six OpenStreetMap-derived databases this project publishes.

## The routing graph for the in-browser measurement (#2320)

On the owner's ruling of 2026-11-06 on [#2320](https://github.com/openzigs/onyourleft/issues/2320),
for the tablet measurement [#2009](https://github.com/openzigs/onyourleft/issues/2009) asks for.
`apps/web/tools/valhalla/` builds it and its README is the detail.

- **What it is.** One state's Valhalla routing graph, built from an OpenStreetMap extract by the
  official Valhalla tools (`build-graph.sh`). It is a Derivative Database of OpenStreetMap. It holds
  the road network and its routing attributes, as Valhalla keeps them; nothing from a rider.
- **Where it is.** Built on the maintainer's machine, never in CI and never committed. It is hosted
  only on the owner's word at upload time, as one immutable directory on R2,
  `https://tiles.openzigs.com/routing/<release>/`, by `upload.sh`.
- **Its licence.** Hosting it Publicly Uses and Publicly Conveys it, so it is offered **under ODbL
  1.0** (§4.4 a.i). The directory carries `NOTICE.txt` with the licence's URI and §4.3 a's example
  notice (§4.2 b and d, §4.3), and `manifest.json` names the licence too. **§4.6 a:** `graph.tar`
  in the same directory is the entire derived database, a plain file anyone can copy.
- **Attribution.** The measurement page shows `© OpenStreetMap contributors` and the ODbL
  (`basemap.ts` §`OSM_ATTRIBUTION`, §`ODBL_LICENCE_URL`). It draws no map.
- **What it does not change.** The world corridor store's reasoning above is untouched: the graph is
  built from an extract, never from the archive or the store, and nothing a rider records goes into
  it. When snapping ships to riders (#2009's build), how its graph is published is decided then.
- **Since #2734 the route planner routes on it** ([ADR 0097](adr/0097-in-browser-valhalla-is-a-routing-tier-when-there-is-no-instance.md)
  D-6), from the release `routing/browser-graph.ts` §`PUBLISHED_ROUTING_GRAPH_URL` names. The
  directory is published as above. A leg the app routes on it is a Produced Work, drawn on the
  planner's map beside `© OpenStreetMap contributors`, and the Credits screen names OpenStreetMap and
  the ODbL. A planner whose map engine did not load shows no credit beside its legs. That is a
  known gap, recorded in #2734's pull request.

## The lap race's built-in circuits

[ADR 0064](adr/0064-built-in-lap-race-circuits-shipped-in-the-app-under-odbl.md), **Accepted** on
2026-11-06 on the owner's [ruling of that day](https://github.com/openzigs/onyourleft/pull/2297#issuecomment-6700261818) on #2297, after the ruling of the same day on
[#2293](https://github.com/openzigs/onyourleft/issues/2293). Built by #2293.

- **What is in it.** Four short loops for solo races against bots, one JSON file each, in
  `apps/web/src/game/circuits/data/`: the loop's line, drawn on the project's own archive's
  streets by `apps/web/tools/circuits/author-circuit.ts` (run by hand, never in CI), and its
  heights from USGS 3DEP, with no corridor, no OSM identifier and no name but the circuit's own.
  Committed, named in `ASSETS.toml` with a digest each, and shipped inside the app.
- **Its licence.** Each file is treated as a Derivative Database that is Publicly Conveyed, so it is
  offered under ODbL 1.0 with the licence, source and §4.3 notice inside it and a
  `LICENCE-ODbL.txt` beside it, copied byte for byte into `apps/web/public/licences/`.
  `ASSET004` admits `ODbL-1.0` for that directory's `.json` files and nothing else, and
  `circuits.test.ts` holds the fields inside each file and the notice beside them. §4.6 a is the
  files themselves, in the repository and in every build.
- **Where attribution is shown.** Beside the circuits in the course picker, with a link to the
  credits screen, whose *Map data* entry says the app ships them and reads their notice in place;
  and on the ride screen for the whole of a ride on a circuit, in every world.
- **Never copied off the device.** A circuit's id is in a `circuit:` namespace no route id may
  carry; it is never saved as a route, synced, exported or shared. Since ADR 0115 it may be a room's
  course: the room names it by that id, and no instance is sent or holds its file. What the instance
  is sent and stores for such a room is the id, a SHA-256 of the road, the course's length and its
  whole list of grade steps (distance and gradient to 0.1 %, at the profile's own spacing: 3,069
  steps, about 76 KB, for the longest course shipped at ADR 0115). No position, name or height is
  sent. ADR 0115 D-3.7 gives the reading of that list under the licence, as its author's reading and
  not a legal opinion.
- **The on-device store is unchanged.** A circuit's corridor, with the realistic world chosen, is
  read and kept like any route's, under its `circuit:` key and the owner, and never leaves the
  device.

## The built-in Delivery levels

[ADR 0065](adr/0065-built-in-delivery-levels-shipped-in-the-app-under-odbl.md), **Accepted** on
2026-11-08. The format and its build tool are #2361's; the first two levels are #2362's.

- **What is in it.** Short town rounds for solo Delivery, one JSON file each, in
  `apps/web/src/game/delivery/levels/data/`: the round's line, drawn on the project's own archive's
  streets by `apps/web/tools/delivery-levels/author-level.ts` (run by hand, never in CI), its heights
  from USGS 3DEP, the round's parameters, and **the building footprints of the corridor round the
  line**, with no other layer, no OSM identifier, no address and no name but the level's own. No
  house list and no seed: a ride picks its houses in memory. Committed, named in `ASSETS.toml` with
  a digest each, and shipped inside the app, each file a chunk loaded only when its level is chosen.
- **Its licence.** As the circuits': each file is offered under ODbL 1.0 with the licence fields
  inside it and a `LICENCE-ODbL.txt` beside it, copied byte for byte into `apps/web/public/licences/`
  as `levels-ODbL.txt`. `ASSET004` admits `ODbL-1.0` for that directory's `.json` files, and
  `levels.test.ts` holds the fields, the notice and the size ceilings (2 MiB a file, 8 MiB in all).
- **Where attribution is shown.** Beside the levels on the Delivery picker, with a link to the
  credits screen, whose *Map data* entry says the app ships them and reads their notice in place;
  and on the ride screen for the whole of a ride on a level, in every world.
- **Solo rounds only.** A level's id is in a `level:` namespace no route id may carry; it is never
  saved as a route, synced, exported, shared or a room's course, and nothing of it is kept in the
  on-device corridor store.

## The built-in preset routes on famous US roads

ADR 0112, *Preset routes on famous US roads* (its pull request is
[#4346](https://github.com/openzigs/onyourleft/pull/4346)), **Accepted** on 2026-12-13 on the
owner's rulings of that day, quoted in the epic
[#4334](https://github.com/openzigs/onyourleft/issues/4334). The format, loader, chooser, credits and
authoring script are #4335's; the ten route files are #4336 to #4345.

- **What is in it.** About ten routes on famous public roads, one JSON file each, in
  `apps/web/src/game/presets/data/` (format `onyourleft-preset`, `presets/preset-file.ts`): the
  route's line, point to point or a closed loop, drawn on the project's own archive's streets by
  `apps/web/tools/presets/author-preset.ts` (run by hand, never in CI); its heights from USGS 3DEP,
  never Copernicus, with the elevation model's artefact steps interpolated across
  (`tools/presets/artefacts.ts`, #4404); its real name; and its trainer segments as start and end distances along the
  same line, not a second copy of the points. No corridor, no OSM identifier, no street name, no
  address. Committed, named in `ASSETS.toml` with a digest each, and shipped inside the app, each
  file a chunk of its own loaded when the game first lists them, precached for offline use.
- **Its licence.** As the circuits': each file is offered under ODbL 1.0 with the licence fields
  inside it and a `LICENCE-ODbL.txt` beside it, copied byte for byte into
  `apps/web/public/licences/` as `presets-ODbL.txt`. `ASSET004` admits `ODbL-1.0` for that
  directory's `.json` files, and `presets.test.ts` holds the fields and the notice. §4.6 a is the
  files themselves, in the repository and in every build.
- **Where attribution is shown.** Beside the presets in the ride setup's chooser, with a link to the
  credits screen, whose *Map data* entry says the app ships them, credits USGS 3DEP and reads their
  notice in place; and on the ride screen for the whole of a ride on a preset, in every world.
- **Never copied off the device.** A preset's id is in a `preset:` namespace no route id may carry;
  it is never saved as a route, synced, exported or shared. Since ADR 0115 it may be a room's
  course: the room names it by that id, and no instance is sent or holds its file. What the instance
  is sent and stores for such a room is the id, a SHA-256 of the road, the course's length and its
  whole list of grade steps (distance and gradient to 0.1 %, at the profile's own spacing: 3,069
  steps, about 76 KB, for the longest course shipped at ADR 0115). No position, name or height is
  sent. ADR 0115 D-3.7 gives the reading of that list under the licence, as its author's reading and
  not a legal opinion. A ride on one saves as an activity like any other ride.
- **What is planted beside one is a second database, under the same licence.** The next section.
- **The on-device store is unchanged.** A preset's corridor, with the realistic world chosen, is
  read and kept like any route's, under its `preset:` key and the owner, and never leaves the
  device.

## What is planted beside a built-in route

A preset may have a composition file ([#4645](https://github.com/openzigs/onyourleft/issues/4645)).
**The owner ruled on 2026-12-25 that Central Park's is published under the ODbL 1.0, and later those
of the other nine built-in routes, each as it is finished.**
[ADR 0118](adr/0118-a-built-in-routes-light-worked-out-offline-and-shipped-under-odbl.md) carries the
ruling in its *Amendments*, for these files beside the light files it was written for.

- **What is in it.** One JSON file a route, in `apps/web/src/game/composed/data/` (format
  `onyourleft-composition`, `composed/composition-file.ts`): rows of trees, rocks and furniture as
  start and end distances along the preset's line, as a trainer segment's are (ADR 0112 D-3.2).
  Which ground is water, path or building is asked of the ride's map on the device, and is never
  written into the file. No outline, name, address or OpenStreetMap identifier.
- **What it owes the map.** The map was looked at while the rows were set. Of the 104 rows of plants
  in Central Park's file, 75 were first placed from a table of Wikidata's points (CC0-1.0) and
  written descriptions, each named in the file, after looking at pictures of the ride without them.
  One point of that table, the middle of the reservoir, was typed in by hand with no source recorded.
  The other 29 were added after looking at pictures of the ride with the first rows in it. All those
  pictures are drawn over the map. Eleven of the 29 stand where they do because the mapped footways
  left the road's edge bare: they carry `"rests": "pictures"`. How close, how tall and how far off
  the rows stand was also changed after looking, and after counting how many plants the map refused
  and why; the avenues were asked for closer because the paths thin them. No position of a path, a
  shore or an outline was written into a row.
- **Its licence.** As the presets': the licence fields and `© OpenStreetMap contributors` are inside
  each file, and `parseComposition` refuses a file without them. A `LICENCE-ODbL.txt` is beside the
  files, copied byte for byte into `apps/web/public/licences/` as `compositions-ODbL.txt`. Each file
  is named in `ASSETS.toml` with its digest, `ASSET004` admits `ODbL-1.0` for that directory's
  `.json` files, and `composition-file.test.ts` holds the fields, the entry and the notice. §4.6 a is
  the files themselves, in the repository and in every build. The program that reads them stays
  under `AGPL-3.0-or-later`.
- **Where attribution is shown.** On the ride screen for the whole of a ride on a preset, in every
  world. The credits screen's *Map data* entry says so of these files too, in the owner's wording of
  2026-12-25, and reads their notice in place.

## A built-in route's light, worked out offline

[ADR 0118](adr/0118-a-built-in-routes-light-worked-out-offline-and-shipped-under-odbl.md),
**Accepted** by the owner on 2026-12-24 for
[#4641](https://github.com/openzigs/onyourleft/issues/4641). **The Central Park loop's are shipped**,
since [#4846](https://github.com/openzigs/onyourleft/issues/4846): in the repository, at
`apps/web/public/light/central-park/` and `apps/web/src/game/light-data/`, and in every build made
from it. No other route has any yet.

- **What it is.** For a built-in preset route, the shade and one bounce of light over the land
  beside its road, worked out by Blender from the scene the app draws, which is drawn from the
  archive's OpenStreetMap data. No outline, name, address or OpenStreetMap identifier, though a
  building's place can be roughly read back from its shade. For the buildings that shade each 64 m
  square there is one sixteen-bit number, by which a ride notices that they are others now
  ([#4845](https://github.com/openzigs/onyourleft/issues/4845)); it says less of them than the shade.
- **Two sets.** One worked out with the trees in leaf and one with them bare, by one run of the
  command from one scene ([#4846](https://github.com/openzigs/onyourleft/issues/4846)). A ride reads
  the one its season asks for. Each index names its trees, and the digests of the route's and the
  planting's files and the published map it was made from; `tools/light/shipped.test.ts` fails when
  one of those is another now, when a set is of a part of its route, and when the bare one is no more
  open to the sky than the one in leaf. A change of the code that plants or builds is found by the
  nightly job, which gathers the scene again from the map and holds it to the marks in the files and
  to the index's one digest of every plant's place, size and height
  ([#4907](https://github.com/openzigs/onyourleft/issues/4907)). The loop's are 1,012,634 bytes in
  leaf and 926,127 bare, in 53 files: where nothing sheds the two sets share one.
- **What the ODbL asks.** ADR 0118 treats the files as a Derivative Database that is Publicly
  Conveyed: offered under ODbL 1.0, with the licence named in each index and in a `LICENCE.txt`
  beside the files, the credit a ride on a preset already shows, and the files themselves as the
  §4.6 a offer. The notice is one text for every route's files, `apps/web/public/licences/light-ODbL.txt`,
  which `light:bake` copies beside them; the credits screen reads it in place, and names the files in
  the sentence it gives the planting's. The notice offers the files by their folder in this
  repository. `ASSETS.toml` names each file with its digest, and `ASSET004` admits `ODbL-1.0` for the
  indexes, the `.light` files and the `LICENCE.txt` beside them, and nothing else there.
  `apps/mobile/tools/light-notice.sh` refuses a release tag, and an App Store build, that has the
  notice and no light file, and warns of a TestFlight build that does.
- **What it does not change.** The on-device store: the command reads the archive, never a rider's
  corridor. Tests draw with light made up in the test.

## What does not change

The archive itself is distributed by Protomaps as *"an Open Database License Produced Work
(OpenStreetMap attribution required)"* (docs.protomaps.com/basemaps/downloads, read 2026-10-21), and
this project's own code stays under its own licences (`CLAUDE.md` §3): the ODbL governs the data,
not the program that reads it.
