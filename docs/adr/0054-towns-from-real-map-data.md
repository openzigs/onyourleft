# ADR 0054: Towns from real map data — the route's corridor read once from our own basemap archive, held in an ODbL store, and the procedural world kept whole

- **Status**: Accepted, 2026-10-21, by the owner, on the answers to D-8 recorded on
  [#1538](https://github.com/openzigs/onyourleft/issues/1538) that day. Phase B's other issues
  ([#1539](https://github.com/openzigs/onyourleft/issues/1539),
  [#1540](https://github.com/openzigs/onyourleft/issues/1540)) are checked against it
- **Date**: 2026-10-21
- **Deciders**: **the owner**, on the ruling of 2026-10-21 quoted in Context and on the answers D-8
  asks for. Drafted by the author for that approval
- **Issue**: [#1538](https://github.com/openzigs/onyourleft/issues/1538), phase B of the epic
  [#1533](https://github.com/openzigs/onyourleft/issues/1533)
- **Number**: **0054**, the next free number in
  [`docs/agents/conventions.md`](../agents/conventions.md) §7 on 2026-10-21, checked against the
  ownership table in [`docs/architecture.md`](../architecture.md); no open issue or pull request named
  it
- **Supersedes**: [ADR 0032](0032-external-data-for-the-game-world.md) **D-1, in part** — for one
  source (D-2) and three kinds of record (land use, building footprints, footways), and nothing else.
  D-1 below says exactly which sentences of ADR 0032 stop holding and which still do. It is also
  **the successor to [ADR 0012](0012-data-licence.md) that ADR 0012 D-3.2 and ADR 0032 D-5 require**
  before an OSM-derived record is held (D-3 here). ADR 0012 itself is not superseded: its segment
  rules are untouched
- **Relates to**: [ADR 0002](0002-local-first-architecture.md) decision A,
  [ADR 0004](0004-privacy-and-location.md) B, C and D, [ADR 0010](0010-map-tiles-and-routing.md) D-1
  and D-7, [ADR 0024](0024-offline-and-caching-posture.md) D-2,
  [ADR 0026](0026-realistic-game-world.md) D-7, [ADR 0036](0036-a-self-hostable-instance-server-now.md)
  D-3, [ADR 0049](0049-open-asset-sources-for-the-realistic-world.md) (the materials a footprint is
  dressed in), [#1523](https://github.com/openzigs/onyourleft/issues/1523) (the GPU ceiling every
  structure count waits on)

---

## Context

### The ruling this records

The owner, 2026-10-21, on #1533: *"Can we research adding more scenery. Possibly some areas with city
buildings, sidewalks in areas. Possible people running or walking … We also need them to be generated
realistically. Can't have a building sitting out in the forest. Right now the landscape can be
repetitive and sparse."* And on the research that followed: **towns come from real map data**, and
phase B's first issue drafts an ADR that supersedes ADR 0032 D-1, for the owner's approval. This is
that draft.

### Why today's world cannot do what was asked

`apps/web/src/game/settlements.ts` places villages and farmsteads from **the route and a seed only**:
*"no map, no place data, no names."* A site is built if the ground there is level, low and dry. Nothing
in the program knows whether that ground is a forest, a park or a town, so the procedural world cannot
keep a building out of a forest — it can only make one less likely. ADR 0032 D-1 is why: the game
world takes no external data, and its table rejects OpenStreetMap by name.

### What has changed since ADR 0032 was written

ADR 0032 rejected a world fetch on three counts that were not about licence: **there was nowhere to
read it from**, **a request would be made continuously while somebody rides**, and **a world that
needs a network is not there on a turbo in a garage**. Two of the three have moved, and this ADR is
built around the third.

1. **The archive stands, on the project's own host.** ADR 0032's 2026-09-26 amendment records that
   `https://tiles.openzigs.com/basemap-us-20260914.pmtiles` is published (#53) and that every build
   already contacts that host whenever a ride's map is shown (`apps/web/src/map/basemap.ts`
   §`PUBLISHED_BASEMAP_URL`). It is the **Protomaps Basemap v4.15.2** schema, z0–15, US coverage, and
   it holds the records this needs:

   | Layer | Fields read here | Zooms |
   |---|---|---|
   | `buildings` | `kind`, `height`, `min_height` | individual buildings at **z15**; merged below |
   | `landuse` | `kind` (`residential`, `commercial`, `industrial`, `forest`, `wood`, `park`, …) | all |
   | `roads` | `kind`, `kind_detail` (`sidewalk`, `pedestrian`, `path`, …) | all |
   | `water` | presence only | all |

   It has no `building:levels` and no `roof:shape`.
2. **A read need not be continuous.** A route is known before the ride starts. Read once, for the
   route's corridor, when the route is loaded, and the ride itself asks nothing of anybody — the shape
   ADR 0032 D-3 drew for the **route's** elevation (*"once, at planning or import … stored with the
   route"*), now proposed for the world beside it.
3. **Offline is unchanged, and has to stay so.** ADR 0036 D-3(a): no feature that works with no
   network today may start to need one. The procedural world works today. D-4 keeps it, whole.

### What was read, and when

Read on **2026-10-21** with a fetch tool that returns a summary of the page, so the quoted fragments
below are as that tool reported them; a reader relying on a fragment for more than its sense re-reads
the page.

| What | Where | Finding |
|---|---|---|
| The archive's data terms | `https://docs.protomaps.com/basemaps/downloads` | *"distributed as an Open Database License Produced Work (OpenStreetMap attribution required)"* — the same sentence ADR 0010 quotes from 2026-09-03 |
| The layers and their fields | `https://docs.protomaps.com/basemaps/layers` | `buildings`: `kind`, `addr_housenumber`, `height`, `min_height`, `layer`; *"z0-14 contains merged buildings … z15+ contains individual OSM"* buildings. `landuse`: `kind`. `roads`: `kind`, `kind_detail` including `sidewalk` |
| Where a game's OSM credit may go | `https://osmfoundation.org/wiki/Licence/Attribution_Guidelines`, last edited 10 September 2026 | For games, attribution can appear *"on a splash screen on application startup, in the game view, during gameplay, on the credits page, in the menu, or in another suitable location"*; the text credits "OpenStreetMap", for example *"© OpenStreetMap contributors"* |

---

## Decision

### D-1 — What of ADR 0032 D-1 this supersedes, and what still holds

ADR 0032 D-1 made three checkable statements. This ADR changes the third and leaves the first true (`game/` still makes no request; the one
module outside it does); the
second, and every other ruling in that ADR, stands.

| ADR 0032 D-1 | After this ADR |
|---|---|
| **1.** No runtime request is made by anything under `apps/web/src/game/` | **Still true.** `game/` stays pure and names no network primitive. The read is made by **one module outside `game/`** (D-2), and `game/` reads its result from the store |
| **2.** No dataset derived from an external source is committed | **Still true.** Nothing is committed: the records arrive per route, on the rider's device |
| **3.** No structured record from an external source is persisted | **Superseded** for the records D-2 lists, held only in the store D-3 defines |
| The table's **OpenStreetMap** row, *"Rejected"* | **Admitted**, through the project's own Protomaps archive only, for the records D-2 lists |
| Every other row: Copernicus GLO-30, ESA WorldCover, Mapterhorn, SRTM/NASADEM/3DEP, OpenMapTiles, street-level imagery | **Unchanged.** Still rejected, for ADR 0032's reasons |
| D-3: the route's elevation is not the world's | **Unchanged.** The hillside beside the road is still invented; this ADR reads no elevation |

ADR 0032 D-4 is the checklist a fetch owes. Its answers are D-2 (items 1–3), D-6 (items 4 and 5), and
D-4 here (item 6 and the seventh, offline).

### D-2 — The source: the configured basemap archive, read once per route, for its corridor only

1. **One origin, the one the map already uses.** The archive is the URL `apps/web/src/map/basemap.ts`
   resolves — `PUBLISHED_BASEMAP_URL` by default, or the build's `VITE_BASEMAP_PMTILES_URL`, so a
   self-hoster who points the map at an archive of their own points the world there too. No other
   host is ever contacted for the world. This is ADR 0032 D-4 item 1.
2. **Four layers, the fields in Context's table, and nothing else.** `pois` and `places` are **not
   read**: they carry names, and the world names no place (`settlements.ts`: a signpost *"carries no
   words"*). From `buildings`, `addr_housenumber` is **dropped on read** — an address is not scenery.
   No OSM identifier is kept. `water` is read although #1538 did not list it, because D-5's own rule
   (never on water) cannot be applied without it.
3. **The corridor only.** The z15 tiles within a fixed distance of the route's line — at most
   **300 m** either side, which is beyond anything the world places a structure at today; #1539 sets
   the number to what the renderer draws and states its tile and byte cost. A cap on tiles per route
   is #1539's, with its measurement.
4. **When a route is chosen or saved, never during a ride.** The read runs when the rider chooses a
   route to ride, before the ride starts, and when the rider saves a route, and its result is kept
   (D-3), so a second ride of the same route asks nothing. A save never waits on the read and never
   fails because of it: the route is saved first, and a read that fails leaves the route saved and
   the world procedural. **No request for the world is made while a ride is recording.** A read still running
   when the ride starts is abandoned, and that ride is drawn from whatever was already kept. This is
   the answer to ADR 0032 D-1's second count: the disclosure is one corridor, once, and not a sequence
   of positions for an hour.
5. **One module, seen by the gate.** The read is made by one module outside `game/`, which issues
   its archive range requests with its own single `fetch`. It does **not** hand the job to the
   `pmtiles` package's built-in fetching source, because a `fetch` inside a dependency is invisible
   to `apps/web/src/privacy/no-network.test.ts`. That module gains one `PERMITTED_NETWORK_CALLS`
   entry, `primitive: 'fetch', count: 1`. It is not instance traffic, so ADR 0036 D-3(a)'s *"exactly
   one module for instance traffic"* is not touched. ADR 0032 D-4 items 2 and 3 — a static assertion
   that the module's configuration names no other origin, and a browser-gate assertion that no other
   host is contacted — are owed by #1539, both of them.

### D-3 — The ODbL store: the successor to ADR 0012 that ADR 0032 D-5 requires

ADR 0012 D-3 lets OSM-derived records be held on four conditions and says the store is declared ODbL
in a successor ADR. This is that declaration.

1. **Its own object store**, in `packages/store`, never fields on `RouteRecord` or on any other
   record. One entry per **(owner, route)**, read only through a call that takes the owner, so the
   store joins `packages/store/src/activity-store.scoping.test.ts`'s derived enumeration like every
   other owner-scoped read (`CLAUDE.md` §6, cross-athlete exposure).
2. **Declared ODbL 1.0.** The store's contents are treated as a **Derivative Database** of
   OpenStreetMap. Protomaps calls its archive a Produced Work, and a drawn tile is one; but footprints,
   heights, land-use classes and footway lines read back out of a vector tile into records are
   records, and this ADR does not lean on the archive's label to say otherwise. If the store is ever
   Publicly Used, it is under ODbL 1.0 (§4.4 a.i) — share-alike for the derived database — and the
   ADR that makes it public decides ODbL §4.6 a or b then, as ADR 0012 D-4 requires.
3. **What is in it, in one sentence** (ADR 0012 D-3.4): per route, building footprint polygons with
   `kind`, `height` and `min_height`; land-use polygons with `kind`; water polygons; footway lines
   with `kind` and `kind_detail`; and which tiles were read and when — no OSM identifier, no name, no
   address.
4. **Droppable without loss.** Nothing of the rider's is in it and nothing of the rider's points into
   it. Deleting it costs the rider a re-read, or the procedural world (D-4), and never a ride, a route
   or a setting. It is erased with its route and by the device erase.
5. **Nothing in it leaves the device.** Not in an activity export, not in *export everything*, not in
   instance sync, not in a shared route, not in a ride write-up's context. So nothing in it is
   Publicly Used and §4.4 is not engaged. ⚠️ **ADR 0012 D-2's reason 1 — *"there is no OSM-derived
   database"* — is false for this store**, so the line that holds it is reason 2 alone: it is never
   published. That makes this item load-bearing. **A change that sends any of this store's contents
   anywhere is a change to this ADR**, not a review note.

   ⚠️ **This overrides a warning, openly.** ADR 0012 D-2 says *"do not cite reason 2 without reason
   1"*, because reason 2 (nothing is published) expires once a server exists, and ADR 0032 D-5
   repeats it. There is now an instance server (ADR 0036), instance sync, and AI write-ups that run
   on it (ADR 0046). This ADR cites reason 2 alone anyway, for this store only, because the
   alternative is to publish an OSM-derived database under ODbL, which D-8 does not ask for. A
   documented ban is not a gate (CLAUDE.md §8), so **#1539 owes a test that fails if this store
   reaches any export, export-everything, instance-sync or write-up payload**: it builds each
   payload from a route whose store is populated and asserts that no byte of the store's records
   (footprint, land-use, water or footway) is in it, and it is derived from the payload builders so
   that a new one is a red test until it is listed.
6. **Attribution in the frame.** A frame drawn from these records is treated as a Produced Work (ODbL §4.3,
   ADR 0032 D-5) — with ADR 0032 D-5's caveat carried forward: the OSM Produced Work guideline does
   not say that a 3D scene is one, so this ADR does not rest on it (D-3.1 treats the store as a
   Derivative Database regardless), and the credit is given as a courtesy that costs nothing — and attribution is owed wherever it is shown. While any part of the drawn world came
   from the store, the game view shows **"© OpenStreetMap contributors"**; the credits screen
   (`apps/web/src/credits/`) gains the same line. In the game view it is a small line in a corner, clear
   of the HUD, for the whole ride (D-8 Q3). A ride drawn wholly from the procedural world shows no credit, because it owes none.

### D-4 — No data: today's procedural world, unchanged

ADR 0036 D-3(a) and ADR 0002 decision A, and ADR 0032 D-4's sixth and seventh items.

1. **When there is nothing to read, the world is today's world.** Outside the archive's coverage
   (everywhere outside the US), offline, with map tiles switched off (D-6.4), when the read failed or
   had not finished, and inside a privacy zone (D-6.3), `settlements.ts` builds exactly what it builds
   today from the same route and seed. #1540 holds this with a test: an empty store gives a world
   equal, item for item, to the world the procedural placer gives with no store at all.
2. **Per stretch, not per route.** Map data where it was read, the procedural world where it was not,
   decided per settlement site, so a route that leaves the US, or passes a privacy zone, is mixed
   rather than refused.
3. **No error, no prompt.** The absence of map data is a normal state and the rider is not told about
   it as a failure. The OSM credit's presence (D-3.6) is the only visible difference.
4. **A self-hoster with no cloud account** (ADR 0002 A) gets the procedural world, or the map-data
   world from an archive they host themselves through `VITE_BASEMAP_PMTILES_URL`. Written down here,
   as ADR 0032 D-4.6 requires.
5. **Nothing that rides today needs the network after this ADR**, and the ride never waits for the
   read.

### D-5 — Placement: a building stands only where the map says people built

These are rules for #1540 and #1541 to hold with tests; the numbers in them are those issues'.

1. **A building needs a footprint, or built-up land behind it.** Either it is a footprint from
   `buildings` (`kind` `building` or `building_part`), drawn on that footprint at that footprint's
   height; or it is a **procedural lot** inside built-up land use — `residential`, `commercial` or
   `industrial` at least, with any other kind added only by naming it in the code beside this rule.
2. **Never on forest, wood, water or park.** A footprint or lot that overlaps any of them is not
   built, whatever else is true. Footprints in OSM inside a park (a pavilion, a toilet block) are the
   one exception worth a line in the code, and #1540 decides whether to keep them.
3. **Where map data was read, the procedural placer does not also place a village there.** A stretch
   with data and no footprint and no built-up land is countryside, and stays countryside. This is the
   rule that keeps a procedural village out of a real forest.
4. **The road wins.** The route is the rider's own line and OSM's road may sit metres from it, so
   every footprint and lot keeps `settlements.ts` §`structureClearance` from every segment of the
   whole route, exactly as a procedural building does today, and is dropped otherwise. The level and
   dry rules stay for procedural lots.
5. **Footways from `kind_detail`.** `roads` features with `kind_detail` `sidewalk` (and the footway
   and pedestrian kinds #1540 lists) are drawn as the kerbed pavement #1535 builds, along their own
   line, and they are where #1541's pedestrians walk. Where there is no data, #1535's procedural
   pavements stand.
6. **The structure cap does not rise with this ADR.** `realistic-budget.ts`
   §`REALISTIC_STRUCTURE_ITEMS` is **36** today and a real town has hundreds of footprints, so the
   nearest come first, within the cap. The cap rises only **after #1523's fix is on main** and only to
   a number measured with Part AH on the tablet against #1523's after-row, recorded in
   `realistic-budget.ts` with that measurement — never a number chosen in this ADR. The stylised
   world's cap is unchanged.
7. **Nothing names a place.** No street name, house number, shop name or brand reaches the world, and
   a signpost still carries no words.

### D-6 — Privacy: the corridor read sends nothing a map read does not, and stops short of a zone

1. **What the request carries.** Byte-range requests for one archive file, to the origin of D-2.1,
   with no coordinate, no route id, no athlete id and no credential in the URL, a header or a body.
   ⚠️ **The ranges are a function of location**: the host can work out which tiles were read, as it
   can from any map tile request today, and with them the route's corridor at z15 tile size — about 0.8 km across at 49 N and about 1.1 km at 25 N (a z15 tile, 0.64–1.23 km² over the archive's 24–50 N, as `apps/mobile/src/android/data-safety.ts` has it). Stated plainly rather than minimised: that is a more exact outline of
   one route than a map view at a lower zoom, sent once per route, to the same host and with the same
   IP address a map view already sends. ADR 0010 D-7's question — who observes it — has the answer it
   has for the map: the project's own archive host and its CDN, or the self-hoster's own.
2. **A `departing` entry** in `apps/web/src/privacy/boundaries.ts` for that request, owed by #1539,
   and which says in its own words that a tile range is a coarse location. ADR 0032 D-4 item 4's
   *"no coordinate pair departs"* test cannot fire here, because the location travels as byte offsets
   in a `Range` header and not as a pair; the control that protects the rider is D-6.3, so #1539
   also owes tests that map each requested range back to its tile and check it against the
   athlete's privacy zones, and that with tiles off nothing is requested.
3. **A privacy zone stays trimmed.** No tile that touches one of the athlete's privacy zones (ADR 0004
   B, at the zone's own radius) is requested, and the world there is procedural (D-4.2). The read
   never asks for the tiles touching a rider's zone, which is stricter than the map view, and
   deliberately so. ⚠️ **The gap is visible**: a corridor with the zone's tiles left out shows the
   host a hole, and the hole bounds where the zone is. The rule is still right, since asking for the
   tiles would be worse, but it hides the tiles and not the fact that something is hidden.
4. **The map-tiles switch governs it.** With map tiles off (`apps/web/src/map/tiles-preference.ts`),
   nothing is asked of the tile host, for the map or for the world. One switch, because a rider who
   turned tiles off asked for exactly that. D-8 Q4.
5. **Disclosure and the Play answer move with this, in the same pull request as the read** (the
   precedent is #387, which changed the policy and `data-safety.ts` with `no-network.test.ts`).
   (a) `docs/privacy-policy.md` says tiles are requested *"when a map is on screen"* and *"to draw a
   ride that has a GPS track"*; the world read breaks both, so #1539 rewrites those sentences and
   the retained-record description. (b) `apps/mobile/src/android/data-safety.ts` answers Approximate
   location on two facts: the tile host's retained record holds **no `Range` field**, and **every
   request names one file**. The read must keep both: it is a range request on that one file and
   **never a `z/x/y` URL**, and #1539 re-checks the retained record. (c) The tiles switch is
   labelled *"Draw map tiles under my rides"* (`SettingsView.tsx`), which D-6.4 makes inaccurate,
   so the label and the policy's description of it change with the read. (d) A planet archive
   (D-8 Q1) would change (b)'s area reasoning, which is written for the 24–50 N archive.
6. **The store is location data.** It outlines where a route goes. ADR 0004 D applies to it and to the
   read: an error or log line names the field and the constraint and never a coordinate or a tile's
   `z/x/y`, which is a coordinate at tile precision.

### D-7 — Height alone, and what is not read

The archive carries `height` and `min_height` and no `building:levels` or `roof:shape`. The proposal,
for D-8 Q2: a footprint is drawn at its `height` (above `min_height`); where `height` is missing, a
height is chosen by `kind` and footprint area and hashed per footprint so it is the same on lap two;
storeys are `height` divided by a fixed storey height, which places the windows; the roof is chosen by
footprint area and height (flat for large or tall, pitched for small), hashed. Reading
`building:levels` or `roof:shape` would need an archive built by this project rather than copied from
Protomaps (ADR 0010 D-1, *"We do not generate"*), which is a separate decision.

### D-8 — What the owner is asked to rule on

> **Answered by the owner, 2026-10-21, on [#1538](https://github.com/openzigs/onyourleft/issues/1538).**
> Q0: accepted before merge. Q1: (i), today's procedural world outside the US; a planet archive
> stays open as [#1554](https://github.com/openzigs/onyourleft/issues/1554). Q2: yes, `height` alone
> with D-7's rules for now; an archive of the project's own that keeps `building:levels` and
> `roof:shape` is [#1557](https://github.com/openzigs/onyourleft/issues/1557), later. Q3: the
> recommended corner line plus the credits screen. Q4, Q5 and Q6: yes. The owner also ruled that the
> read runs when a route is saved as well as when it is chosen (D-2.4). The questions are kept below
> as they were asked.

1. **Q0 — Accept this ADR before it merges, or merge it as Proposed?** Recommended: **accept before
   merge**, and the pull request flips the Status line. A Status line cannot be changed by an
   amendment afterwards (ADR 0013), which is why ADR 0044's acceptance needed ADR 0052 D-5.
2. **Q1 — What riders outside the US get, and what it would cost.** Options: (i) **today's
   procedural world, unchanged** (D-4): free, no change. (ii) **A Protomaps planet build** on the
   project's own host: `docs/cost-model.md` measures it at 138 GB (build `20260915`), about
   **2.07 USD a month** for R2 storage, plus its tile-request line; ADR 0010's ~120 GB is stale.
   No paid service is a prerequisite (ADR 0036 D-7), because a self-hoster can serve the same
   archive from their own disk. (iii) **OSM extracts** of chosen regions, built by this project:
   free to host at a fraction of (ii)'s size, but the build is ours to run (ADR 0010 D-1, *"we do
   not generate"*), so it needs its own decision. Coverage outside the US by (ii) or (iii) is not
   free of an owner decision, since it changes `docs/cost-model.md` and the Play Data Safety
   answer in D-6.5(d). Recommended: **(i) in this ADR**, with (ii) raised as the unavoidable-cost
   question for the owner: about 2 USD a month more, and a re-reading of Approximate location.
3. **Q2 — Is `height` alone enough?** Recommended: **yes**, with D-7's rules for storeys and roofs.
4. **Q3 — Where the OSM credit sits in the game view.** Recommended: **a small line in a corner of
   the game view, clear of the HUD, for the whole ride**, plus the credits screen. The guideline
   permits the credits page alone for a game; a corner line is the reading that holds for a rider who
   never opens the credits.
5. **Q4 — Does the map-tiles switch govern the world read too?** Recommended: **yes**, one switch
   (D-6.4).
6. **Q5 — A privacy zone stops the read** at any tile touching the zone (D-6.3). Recommended: **yes**.
7. **Q6 — No read while a ride records** (D-2.4), so a route is read only when chosen and before the
   ride starts. Recommended: **yes**; the cost is that the first ride of a newly chosen route started
   at once may be procedural.

---

## Consequences

### What this enables

- **Towns where towns are.** A US route through a town draws that town's buildings at their own
  heights and their own pavements, and a stretch through a forest draws no house.
- **Phase B can start**: #1539 (the corridor read and the store) and #1540
  (buildings from footprints and lots) have a document to be checked against.
- **Phase D's land classes** (#1542) have a source where data exists.

### What this costs

- **A new request, and a sharper outline of one route to the tile host**, once per route (D-6.1).
- **An ODbL store whose only protection from share-alike is that it never leaves the device**
  (D-3.5). Every future sync, share or export feature has to keep it out, and has to know to.
- **An attribution obligation in the frame** (D-3.6).
- **Two worlds to keep working**: the procedural world is no longer the only path, and D-4's
  equality test is what stops it rotting.
- **US only.** A rider anywhere else sees no change, which is honest and is D-8 Q1.
- **More code paths to test**: a module with a network primitive, a store, a scoping entry, a
  boundary entry and two gate assertions, before one building is drawn.

### Constraints this places on other work

| Issue | Constraint |
|---|---|
| [#1539](https://github.com/openzigs/onyourleft/issues/1539) | D-2 and D-3 in full, including D-3.5's payload test; D-6.2–D-6.6, including the range-to-zone and tiles-off tests, `docs/privacy-policy.md`, `data-safety.ts` and the switch label (D-6.5); the `PERMITTED_NETWORK_CALLS` entry, the static origin assertion and the browser-gate host assertion; the scoping-test entry; states its tile, byte and time cost |
| [#1540](https://github.com/openzigs/onyourleft/issues/1540) | D-4.1's equality test; D-5.1–D-5.4, D-5.6 and D-5.7; D-7 as the owner rules it; draw calls, triangles and texture memory measured with Part AH |
| [#1535](https://github.com/openzigs/onyourleft/issues/1535), [#1541](https://github.com/openzigs/onyourleft/issues/1541) | D-5.5: footways from data where read, procedural pavements otherwise |
| [#1542](https://github.com/openzigs/onyourleft/issues/1542) | Land use only through D-3's store and D-2's read; nothing of its own |
| Any sync, share or export feature | D-3.5: the store's contents never leave the device without a change to this ADR |
| ADR 0032 and ADR 0012 | Each gains one appended entry under ADR 0013 pointing here, in the pull request that accepted this ADR |

---

## What would make this ADR wrong

- **The store starts to leave the device.** Instance sync of routes is the likely road. Then
  ODbL §4.4 is live and this ADR is superseded by one that publishes the store under ODbL and decides
  §4.6.
- **The archive moves to a schema without `height`, `kind_detail` or z15 buildings**, or its terms
  change. D-2 names v4.15.2's fields; a new archive is checked against them before it is configured.
- **The tablet cannot carry a town.** If Part AH shows that even the nearest 36 footprints, dressed,
  put the realistic rung back on #1523's ceiling, D-5.6 holds the cap and phase B draws fewer, plainer
  buildings — the budget wins over this ADR.
- **OSM building coverage on a route is thin.** D-5.3 then draws a real stretch as countryside where
  a town stands unmapped. That is the price of *"can't have a building sitting out in the forest"*,
  and it is the rule the owner asked for.

## Amendments

Appended under [ADR 0013](0013-adr-amendments.md). Nothing above this line has been edited.

- **2026-10-22** — **Street lines are a fourth kind of record in `worldCorridors`.** The Context says
  *"three kinds of record (land use, building footprints, footways), and nothing else"* and D-3.3
  lists footway lines only. #1565 (cross streets at their mapped junctions) asked, at the owner's
  request, for the mapped streets themselves, so the store now also holds **street lines with `kind`,
  `kind_detail` and whether each is a bridge or a tunnel** (the decoder's `StreetFeature`: motorway to
  service road, its `grade` from the tile's `is_bridge` and `is_tunnel`, read as booleans and only for
  a street; no OSM identifier, no name). D-3.3's sentence reads, from this date: building footprint
  polygons with `kind`, `height` and `min_height`; land-use polygons with `kind`; water polygons;
  footway lines with `kind` and `kind_detail`; street lines with `kind`, `kind_detail` and whether each
  is a bridge or a tunnel; and which tiles were read and when. What still stands, unchanged: D-3.1 to
  D-3.6, including that the store never leaves the device (D-3.5), is ODbL 1.0 data and is droppable
  without loss. The street lines are bounded at read time by the decoder and at use by
  `STREET_MAX_METRES`.
- **2026-10-24** — **The archive does carry `building:levels`, folded into `height`**
  ([#1629](https://github.com/openzigs/onyourleft/issues/1629), the owner's ruling of that day on
  [#1628](https://github.com/openzigs/onyourleft/issues/1628)). Context item 1's *"It has no
  `building:levels`"* and D-7's first sentence, *"The archive carries `height` and `min_height` and no
  `building:levels`"*, were wrong. Protomaps' `Buildings.java` §`parseHeight` (protomaps/basemaps at
  [`8da818b4`](https://github.com/protomaps/basemaps/blob/8da818b44572c2c0b3f8f2ecdece3bad1c9ad75d/tiles/src/main/java/com/protomaps/basemap/layers/Buildings.java#L69-L78),
  tiles 4.13.3, and unchanged on `main`) writes `height = max(levels, 1) × 3 + 2` for a building
  with `building:levels` and no `height`, so the field is in the archive as a height. D-7's rule of
  storeys as `height` over a fixed storey read each such building one storey too tall. From this
  date `storeysFor` (`apps/web/src/game/footprint-buildings.ts`) reads a height within 0.01 m of
  `3L + 2`, for a whole `L ≥ 1`, as `L` storeys, and every other height as before; the eaves stay at
  the mapped height. What still holds, unchanged: `roof:shape` and the OSM building type are not in
  the archive, and reading them is still
  [#1557](https://github.com/openzigs/onyourleft/issues/1557).
- **2026-10-24** — **`places` kind and rank, never a name: see
  [ADR 0055](0055-place-kinds-and-ranks-from-the-corridor-never-a-name.md)**
  ([#1631](https://github.com/openzigs/onyourleft/issues/1631), on the owner's ruling (a) of that day
  on [#1628](https://github.com/openzigs/onyourleft/issues/1628)). ADR 0055 supersedes **D-2.2 in
  part**: the `places` layer is read, for its `kind`, `kind_detail`, `population_rank` and position
  only, from the z15 tiles D-2.3 already fetches, as a prior for the urban class. It also adds a
  fifth kind of record to **D-3.3**'s sentence: *place points with `kind`, `kind_detail` and
  `population_rank`*. ADR 0055 was accepted by the owner on #1631 on 2026-10-25. What still holds, unchanged: `pois` is not read, no name from any
  layer is read, `addr_housenumber` is dropped, no OSM identifier is kept, D-5.7, and D-3.1 to D-3.6.
- **2026-10-24** — **The demo build ships OpenStreetMap-derived records, under
  [ADR 0056](0056-the-demos-shipped-map-under-odbl.md) (accepted by the owner on 2026-10-25, on the owner's rulings of
  2026-10-24 on [#1643](https://github.com/openzigs/onyourleft/issues/1643)).** D-1 item 2's reason,
  *"the records arrive per route, on the rider's device"*, and D-3.5's consequence that nothing
  OpenStreetMap-derived is Publicly Used, stop being true for the demo build: each preset route's
  decoded corridor is baked into a file in the demo's gitignored output and offered under ODbL 1.0.
  What still stands, unchanged: D-1 item 2's statement (nothing derived from an external source is
  committed), and D-3.5 for the `worldCorridors` store, whose contents never leave the device and
  which the bake never reads. ADR 0056 D-1 says exactly which sentences it supersedes.
- **2026-11-01** — **Building footprints carry twelve more fields, from the project's own archive**
  ([#1788](https://github.com/openzigs/onyourleft/issues/1788), on the owner's ruling D4 of
  2026-10-27 on [#1656](https://github.com/openzigs/onyourleft/issues/1656), and the owner's
  approval of these fields on 2026-11-01 on
  [#1991](https://github.com/openzigs/onyourleft/pull/1991)).
  [#1557](https://github.com/openzigs/onyourleft/issues/1557)'s profile (`apps/web/tools/basemap/`,
  `BuildingTags.java`, merged in [#1974](https://github.com/openzigs/onyourleft/pull/1974)) writes,
  on the z15 `buildings` features only, twelve keys that Protomaps' published build does not carry,
  and [#1789](https://github.com/openzigs/onyourleft/issues/1789)'s decoder reads them into
  `BuildingFeature` (`packages/map-features/src/types.ts`) and, through
  `apps/web/src/game/world-data/corridor.ts` §`packedCorridorFeatures`, into `worldCorridors`.
  Context's table, which D-2.2 names as the fields read, no longer lists every `buildings` field
  read, as the 2026-10-22 entry recorded for `roads`. This entry merges together with the switch of
  the default archive (`apps/web/src/map/basemap.ts` §`PUBLISHED_BASEMAP_URL`) to #1557's US build
  clipped to its extract, so that the store never holds a field this ADR does not name: the fields
  are stored with a value from that switch, not before, and read from Protomaps' published build
  every one of the twelve is `null`. Each key, the tile's first and `BuildingFeature`'s field
  second, as it is stored:
  - `building_type` → `buildingType`: one of the profile's 29 building types, `house` to `townhall`
    (`apps/web/tools/basemap/building-fields.ts` §`BUILDING_TYPES`); `yes` and every other value are
    `null`;
  - `levels` → `levels`: a whole number, 1 to 100;
  - `roof_levels` → `roofLevels`: a whole number, 0 to 5;
  - `roof_shape` → `roofShape`: one of `flat`, `gabled`, `hipped`, `pyramidal`, `skillion`,
    `half-hipped`, `gambrel`, `side_hipped`, `mansard` and `saltbox`;
  - `roof_orientation` → `roofOrientation`: `along` or `across`;
  - `roof_direction` → `roofDirectionDegrees`: a whole number of degrees, 0 to 345 in steps of 15;
  - `wall_colour` and `roof_colour` → `wallColour` and `roofColour`: an index, 0 to 19, into the
    profile's palette (`BuildingPalette.ENTRIES`), never a colour string;
  - `wall_material` → `wallMaterial`: one of `brick`, `wood`, `stone`, `concrete`, `glass`, `metal`
    and `plaster`;
  - `roof_material` → `roofMaterial`: one of `roof_tiles`, `slate`, `metal`, `asphalt` and
    `concrete`;
  - `start_year` → `startYear`: a whole year, clamped at read to the range 1600 to 2100, two fixed
    bounds of the decoder's own. The profile writes no year later than its build year
    (`BuildingTags.BUILD_YEAR`), but that bound is the build's: it is recorded in the build's record
    (`build_year`) and in no tile, so the decoder cannot apply it;
  - `landmark` → `landmark`: `worship`, `townhall` or `school`.

  Each value is whitelisted or clamped again at read, because an archive a self-hoster configures
  (D-2.1) was not built by that profile. A value the read cannot bring within its rule, and an
  absent one, is `null`, and a whitelisted value is held as the decoder's own constant, so no string
  from a tile is stored. D-3.3's sentence reads, from #1789: building footprint polygons with
  `kind`, `height` and `min_height`, and with the building type, levels, roof levels, roof shape,
  roof orientation, roof direction, wall colour, roof colour, wall material, roof material, start
  year and landmark flag above, each a whitelisted value, a clamped whole number or a palette index;
  land-use polygons with `kind`; water polygons; footway lines with `kind` and `kind_detail`; street
  lines with `kind`, `kind_detail` and whether each is a bridge or a tunnel; place points with
  `kind`, `kind_detail` and `population_rank` (ADR 0055); and which tiles were read and when — no
  OSM identifier, no name, no address. Three statements are false from that switch, when the
  configured archive is one the profile built: Context item 1's *"no `roof:shape`"*; D-7's premise,
  *"The archive carries `height` and `min_height` and no `building:levels` or `roof:shape`"*, and
  with it D-7's title, *"Height alone"*; and the last sentence of the first 2026-10-24 entry,
  *"`roof:shape` and the OSM building type are not in the archive"*. Until a sibling issue under
  #1656 reads a field in the building plan, D-7's rules are still how a footprint is drawn, and
  nothing draws differently because of this entry. What still stands, unchanged: no OSM identifier
  and no name is kept, `addr_housenumber` is dropped, and the profile reads no name, address,
  `building:architecture` or `building:facade`; D-3.1 to D-3.6, including that the store never
  leaves the device (D-3.5); and D-5.7, since the landmark flag is a kind of building and never a
  name. The demo bundle publishes the same fields:
  [ADR 0056](0056-the-demos-shipped-map-under-odbl.md)'s entry of this date.
- **2026-11-03** — **D-5.6's "the nearest come first" has one exception: the nearest four landmarks
  in reach come before it**
  ([#2094](https://github.com/openzigs/onyourleft/issues/2094), PR
  [#2108](https://github.com/openzigs/onyourleft/pull/2108)). Under the cap, `selectMappedBuildings`
  (`apps/web/src/game/mapped-buildings.ts`) takes the nearest `MAPPED_LANDMARKS_AHEAD` (**4**) plans
  of the `civic` family in reach (a place of worship, a school, a town hall; an inferred family is
  never civic) before the nearest-first walk, so a village's church 300 m out is no longer lost
  behind 36 nearer houses. From this date D-5.6's sentence reads: *the nearest come first, within
  the cap, after the nearest four landmarks in reach*. A landmark taken ahead ranks no procedural
  rival in, and it draws from the same budget before any rival is ranked, so on a frame where the
  triangle budget binds it can displace a structure nearer the rider; it opens its surfaces ahead of
  the nearest houses, inside the same 6, so the draw calls do not rise. Beyond four, a landmark
  ranks by distance like any building. **Status: proposed, in force only when the owner approves
  the before/after frames on the owner's course** (#2094's fourth criterion); the PR is not to be
  merged before that, and this entry is to be corrected or struck there if the ruling differs. What
  still holds, unchanged: the cap does not rise (D-5.6's second and third sentences), D-5.7, and
  D-3.1 to D-3.6.
- **2026-11-06** — **D-1's *"Still true"* for ADR 0032 D-1 item 2 stops holding for the lap race's
  built-in circuits, under
  [ADR 0064](0064-built-in-lap-race-circuits-shipped-in-the-app-under-odbl.md)**
  ([#2293](https://github.com/openzigs/onyourleft/issues/2293), accepted that day). Each circuit's
  line and heights are committed under ODbL 1.0, with no corridor in them.
  What still stands, unchanged: D-2 (a circuit's corridor, with the realistic world chosen, is read
  per ride on the device like any route's), D-3.5 for `worldCorridors`, and D-3.6's corridor key, to
  which ADR 0064 D-5.3 adds a second (a ride on a built-in circuit), so that a stylised-world
  ride on a circuit shows the credit that D-3.6 says that world does not. This entry is a pointer and
  changes nothing here.
- **2026-11-08** — **D-1's *"Still true"* for ADR 0032 D-1 item 2 stops holding for the built-in
  Delivery levels too, under [ADR 0065](0065-built-in-delivery-levels-shipped-in-the-app-under-odbl.md)** ([#2360](https://github.com/openzigs/onyourleft/issues/2360), accepted that day). Each level's line,
  heights and corridor building footprints are committed under ODbL 1.0. What still stands,
  unchanged: D-2 and D-3.5, because a level reads no corridor from the archive and writes nothing
  to `worldCorridors`; and D-3.6's corridor key, to which ADR 0065 D-6.5 adds a ride on a level,
  in the realistic world where Delivery runs. This entry is a pointer and changes nothing here.

- **2026-11-10** — **PROPOSED, pending the owner's approval: "nearest" in D-5.6 is measured from the
  road ahead.** D-5.6's *"the nearest come first, within the cap"* measured from the rider. #2429
  (the owner saw buildings appear only beside the bike) ranks the mapped buildings, and the
  procedural structures that compete with them for the cap, by their distance to the next
  `MAPPED_RANKED_AHEAD_METRES` of road ahead (`realistic-budget.ts`). The near and far level of a
  building is still measured from the rider. The guarantee is narrower than "every building in the
  draw distance": the 36-building cap makes that unreachable, so what holds is every front-row
  building (centre within 30 m of the road) up to 100 m ahead.
- **2026-11-15** — **The 2026-11-10 entry's ranking does not reach the field boundaries, and no
  procedural boundary stands beside a mapped house**
  ([#2655](https://github.com/openzigs/onyourleft/issues/2655)). Where OSM maps a suburb's
  footprints and no `landuse=residential`, the ground reads `other`, the procedural fields fenced
  it, and the 2026-11-10 entry's ranking by the road ahead put each fence 5.6 m off the road before
  every house 10 to 25 m off it, so the fences spent the 36-structure cap and the houses were not
  drawn. That entry's *"and the procedural structures that compete with them for the cap"* now
  reads *"and the procedural buildings and signposts that compete with them for the cap"*: a wall,
  a hedge or a fence (the chain-link among them) is not ranked, and takes only what the mapped
  buildings leave, as `structuresAt` (`apps/web/src/game/settlements.ts`) has always given the
  boundaries only what its buildings leave. And `fieldEdgesAt` stands no procedural boundary
  piece within `BOUNDARY_HOUSE_CLEARANCE_METRES` (**31** m straight across, up to 40 m on the
  diagonal) of a kept footprint or its driveway; mapped farmland's own edges (#1542) keep their
  places. Both take structures away and add none: the cap stays at 36 and the frame's triangle
  ceilings do not rise. What still holds, unchanged: the rest of the 2026-11-10 entry, including
  its pending owner approval; the 2026-11-03 landmarks; D-5.6's cap; D-5.1, whose rule for a suburb
  with no footprints at all is left to a separate issue; and D-3.1 to D-3.6.
- **2026-11-15** — **PROPOSED, in force when the owner approves the before/after frames: a protected
  area's boundary is not a forest, and D-5.2 does not hold on one**
  ([#2657](https://github.com/openzigs/onyourleft/issues/2657)). The archive writes a US Forest
  Service area (`boundary=protected_area`, `protect_class` 6) as land use of kind `forest`
  (Protomaps' `Landuse.java`), clipped to each tile, so a whole town inside a national forest read
  as one wood and D-5.2 dropped every footprint in it: the 2026-11-15 tag audit counted 0 houses
  drawn at Big Bear Lake, Ruidoso and Lake Arrowhead. From this date the kinds `forest`,
  `national_park` and `nature_reserve` (`apps/web/src/game/land-class.ts`
  §`PROTECTED_AREA_KINDS`) are a protected area's boundary: each still reads as its class, so where nothing else overlaps it
  what grows there is unchanged, but it ranks below every other mapped class, so built-up or
  farmland inside it takes the cell, and that includes a small mapped `landuse=forest` wood that
  overlaps a residential block: there the overlap reads built-up, trees are not planted and lots may
  be placed; and a footprint on one is built. D-5.2's first sentence
  reads, from this date: *a footprint or lot that overlaps forest, wood, water or park is not built,
  whatever else is true, except where the forest or park it overlaps is only a protected area's boundary*. Two limits,
  stated rather than hidden: `landuse=forest` is written as `forest` too and the tile cannot tell it
  from the boundary, so a footprint mapped on a managed forest is built; and a `boundary=national_park`
  that Protomaps writes as kind `park` cannot be told from a mapped park and still drops its
  footprints. What still holds, unchanged: `wood` (`natural=wood`), water and every other park kind
  drop a footprint as before; procedural lots still need built-up land (D-5.1) and a stretch with no
  built-up land stays countryside (D-5.3); D-5.6's cap; and D-5.7.
- **2026-11-15** — **PROPOSED, pending the owner's ruling on
  [#2658](https://github.com/openzigs/onyourleft/issues/2658): the water polygons D-3.3 already
  holds are drawn, as lakes and wetland beside the road.** Until this date they were read for one
  thing, D-5's *"never on water"*, and through the land mask (`apps/web/src/game/land-class.ts`) to
  keep trees off them, so a lake or the sea beside a mapped road was drawn as bare ground.
  `apps/web/src/game/waterways.ts` §`mappedLakes` now turns the mask's `water` that runs beside the
  road for at least 300 m on one side into a lake drawn by the invented lake's own mesh, at the
  shores the mask measured (at most 240 m out), its water 0.8 m under the road beside it; a
  `wetland` polygon, from either layer, is drawn as level, wet-tinted ground with no open water.
  Where the corridor was read, an invented lake is not drawn, as D-5.3 already holds for an
  invented village. The `waterways.ts` header's *"No map, no hydrography"*, which was ADR 0032 D-1's
  rule and which [#248](https://github.com/openzigs/onyourleft/issues/248) and ADR 0009 were cited
  for, is restated there. No record is added to the store and no field is read that was not
  already: D-3.3's sentence is unchanged. What still stands, unchanged: D-4 (with nothing read, the
  world is exactly today's, lakes and all), D-2, D-3.1 to D-3.6, and the gradient a trainer is sent,
  which is the route's own whatever is drawn beside it. **Status: proposed, in force only when the
  owner rules on #2658 and approves its screenshots and a moving-ride tablet frame check**; the PR
  is not to be merged before that, and this entry is to be corrected or struck there if the ruling
  differs.
- **2026-11-15** — **PROPOSED, pending the owner's ruling on
  [#2659](https://github.com/openzigs/onyourleft/issues/2659): water lines are a new kind of record
  in `worldCorridors`, and the world bridges them where they cross the route.** Context's table
  reads the `water` layer for *"presence only"*, and the decoder kept its polygons alone. From this
  date `packages/map-features` (`schema.ts` §`WATER_LINE_KINDS`) also keeps the layer's **lines whose
  `kind` is `river`, `stream` or `canal`** — Protomaps v4 writes a waterway line's `waterway` tag as
  its `kind` and gives it no `kind_detail` — as `WaterLineFeature`, its kind and its line, and
  nothing else: no name, no OSM identifier, no `layer`. A `ditch` or a `drain` line is dropped at
  decode, because a road crosses one in a culvert, the archive marks no culvert on a line, and one
  kept would draw a bridge over every roadside drain. `apps/web/src/game/world-data/corridor.ts`
  packs them into the store (packed version 5, `CORRIDOR_READER_VERSION` 5, so a row of either
  build is read again by the other and no Dexie schema changes), and `waterways.ts`
  §`mappedCrossings` makes a crossing, with the existing bridge and channel, wherever one crosses
  the drawn road; where the corridor was read, an invented crossing is not drawn. D-3.3's sentence
  reads, from this entry, as the 2026-11-01 entry left it, with *"water polygons"* followed by
  *"; water lines with `kind` (river, stream or canal)"*. What still stands, unchanged: D-2.3's
  corridor and the tiles read, D-3.1 to D-3.6, including that the store never leaves the device
  (D-3.5; `apps/web/src/transfer/world-corridor-not-exported.test.ts` now packs decoded water lines
  too), D-4, and the gradient a trainer is sent, which is the route's own over a mapped bridge as
  over an invented one. **Status: proposed, in force only when the owner rules on #2659 and approves
  its screenshots and a moving-ride tablet frame check**; the PR is not to be merged before that,
  and this entry is to be corrected or struck there if the ruling differs.
- **2026-11-15** — **D-5.1 and D-5.3 are superseded in part by
  [ADR 0070](0070-houses-on-inferred-built-up-land-in-a-suburb-mapped-only-by-its-streets.md)**
  ([#2684](https://github.com/openzigs/onyourleft/issues/2684)), on the owner's ruling of that day:
  a suburb that OpenStreetMap maps by its streets alone, with no footprint and no built-up land use,
  has its ground read as **inferred built-up land** — near a residential street, where the streets
  are as dense as a suburb's — and procedural lots stand there. D-5.3's *"no built-up land"* reads
  *"no built-up land, mapped or inferred"*. ADR 0070 was **Proposed**, and the owner accepted it
  on 2026-11-17 on its pull request [#2694](https://github.com/openzigs/onyourleft/pull/2694).
  What still holds, unchanged: D-5.2, D-5.4 to D-5.7, and the rest of D-5.1. This entry is a
  pointer and changes nothing else here.
- **2026-11-19** — **D-2.3, D-2.4, D-4, D-6.2's range-to-zone tests and D-6.3 are superseded for
  open-world rides only, and D-3 is extended, by
  [ADR 0090](0090-the-open-world-ride-streams-its-map-in-fixed-grid-blocks.md)**
  ([#2884](https://github.com/openzigs/onyourleft/issues/2884)), **Accepted** 2026-11-20 on its pull
  request #2942, on the owner's rulings of 2026-11-19 on the epic [#2880](https://github.com/openzigs/onyourleft/issues/2880): an
  open-world ride, which has no route in advance, reads the archive in fixed-grid blocks while it
  records, reads inside the rider's own privacy zone, waits for its start's blocks, treats the end
  of what it holds as the edge of the map instead of falling back to the procedural world, and keeps
  the blocks it rode on the device in a cache under D-3's rules. What still holds, unchanged: every
  word of this ADR for a route ride, D-4 and D-6.2 included, which keeps its corridor read once
  before the ride; and for every ride D-2.1, D-2.2, D-2.5 (one module, one `fetch`), D-3.1 to D-3.6,
  D-5, D-6.1, D-6.2's `departing` entry and tiles-off test, D-6.4 to D-6.6 and D-7. This entry is a
  pointer and changes nothing here.
- **2026-11-19** — **Two rows of D-1's table are superseded in part, for open-world rides only, by
  [ADR 0087](0087-the-open-world-rides-ground-and-grade-come-from-real-heights.md)**
  ([#2885](https://github.com/openzigs/onyourleft/issues/2885)), **Accepted** 2026-11-20 on its pull
  request #2948, on the owner's ruling Q7 of 2026-11-19 on the epic [#2880](https://github.com/openzigs/onyourleft/issues/2880): the row
  *"D-3: the route's elevation is not the world's — Unchanged"*, and the row that keeps Mapterhorn
  rejected. An open-world ride reads its ground and grade from the project's own Mapterhorn extract
  ([#2013](https://github.com/openzigs/onyourleft/issues/2013)). What still holds, unchanged: both
  rows for every route ride, every other row, and the rest of this ADR. This entry is a pointer and
  changes nothing here.
- **2026-11-19** — **PROPOSED, pending the owner's ruling on
  [#2660](https://github.com/openzigs/onyourleft/issues/2660): railway lines are a new kind of
  record in `worldCorridors`, and the world draws a level crossing where one crosses the route at
  grade.** The decoder dropped every `roads` line whose `kind` is `rail`, so no track and no level
  crossing reached the world. From this date `packages/map-features` (`schema.ts` §`RAIL_KIND`,
  §`RAIL_KIND_DETAILS`) keeps a `rail` line whose `kind_detail` (its OSM `railway` value) is `rail`,
  `light_rail`, `narrow_gauge`, `preserved` or `disused`, as `RailFeature`: that detail, whether it
  is on a bridge or in a tunnel (`is_bridge`, `is_tunnel`, as a street's grade), and its line, and
  nothing else: no name, no operator, no OSM identifier. A `subway`, a `monorail`, a `funicular`, a
  `tram` (which runs in a street rather than across it) and a `miniature` line are dropped at decode.
  `apps/web/src/game/world-data/corridor.ts` packs them into the store (packed version 6,
  `CORRIDOR_READER_VERSION` 6, so a row of either build is read again by the other and no Dexie
  schema changes), and `cross-streets.ts` §`levelCrossings` finds where one crosses the drawn road
  at grade, as a mapped junction is found, and draws ballast with two rails on it a short way off
  each side and the rails across the carriageway, in the side roads' one mesh and under their
  frame bound. D-3.3's sentence reads, from this entry, as the 2026-11-15 entry left it, with
  *"water lines with `kind` (river, stream or canal)"* followed by *"; railway lines with
  `kind_detail` and whether each is a bridge or a tunnel"*. What still stands, unchanged: D-2.3's
  corridor and the tiles read, D-3.1 to D-3.6, including that the store never leaves the device
  (D-3.5; `apps/web/src/transfer/world-corridor-not-exported.test.ts` now packs decoded railway
  lines too), D-4, D-5 (#2693 already keeps procedural lots off railway land), and the gradient a
  trainer is sent, which is the route's own over a crossing as anywhere else. **Status: proposed,
  in force only when the owner rules on #2660 and approves its screenshots and a moving-ride
  tablet frame check**; the PR is not to be merged before that, and this entry is to be corrected
  or struck there if the ruling differs.
- **2026-11-19** — **PROPOSED, pending the owner's ruling on
  [#2696](https://github.com/openzigs/onyourleft/issues/2696): a mapped footprint that touches a
  yard is kept — D-5.2 narrowed for four `park` kinds.** D-5.2 drops a footprint whose centroid or
  any vertex is on mapped wood, water or park, and `land-class.ts` §`LAND_CLASS_OF_KIND` reads
  `garden`, `grass`, `village_green` and `allotments` as `park`. In the archive a `garden` is mostly
  a house's own (spike 0031 counted 1 808 in one downtown corridor) and `grass` a lawn or a verge,
  so a house touching its own garden was dropped. From this entry those four kinds are **yards**
  (`land-class.ts` §`YARD_KINDS`): they stay `park` in the mask, mown, never fenced and with no
  procedural lot, but a footprint touching one is not dropped for it. Where the mask says `park`,
  `footprint-buildings.ts` rule 2 now drops a footprint only if a mapped park that is not a yard
  covers the point or a point half a mask cell from it (§`parkProperNear`), so a garden inside a
  public park still drops a house in it. Measured on 2026-11-19 through the game's own read and
  planning path from `basemap-us-oyl-20261031.pmtiles`, along four public main streets — Oak Park
  IL (Lake St), Truckee CA (Donner Pass Rd), Princeton NJ (Nassau St) and Brookline MA (Beacon
  St) — this keeps **2, 6, 6 and 2** footprints of 3 944, 695, 1 618 and 6 002 that rule 2 dropped
  before; **14, 10, 2 and 10** footprints inside a mapped `park` stay dropped. Questions for the
  owner, each with a recommendation:
  1. **Keep a footprint touching a garden, a lawn, a village green or allotments?**
     Recommended: **yes**, as this entry does.
  2. **Keep a golf course's clubhouse and a park's pavilion** (a footprint inside `golf_course` or
     `park`), D-5.2's "one exception worth a line"? Recommended: **not yet**. They are 2 to 14 a
     place and the park's planting stands where they would; revisit with the owner's screenshots of
     #2685's looks. Nothing in this entry changes them.
  3. **Any other `park` kind a yard** (`recreation_ground`, `dog_park`)? Recommended: **no**;
     they are public grounds, and D-5.2 is about those.

  What still stands, unchanged: D-5.2 for every other `park` kind, wood and water; #2657's
  protected-area rule; #2754's beach inside a park; D-5.1 and D-5.3 to D-5.7. Held by
  `apps/web/src/game/footprints-on-yards.test.ts`, which reads `footprintPlans`' verdicts. **Status:
  proposed, in force only when the owner rules on #2696 and approves its screenshots and a
  moving-ride tablet frame check**; the PR is not to be merged before that, and this entry is to
  be corrected or struck there if the ruling differs.
- **2026-11-19** — **The open-world ride's street graph reads three more `roads` fields: see
  [ADR 0091](0091-the-open-world-street-graph-is-built-from-our-z15-tiles.md)**
  ([#2886](https://github.com/openzigs/onyourleft/issues/2886), on the owner's ruling Q3 of that day
  on the epic [#2880](https://github.com/openzigs/onyourleft/issues/2880)). For the open-world ride
  only, ADR 0091 D-2 extends D-2.2's fields read from `roads` with `oneway` (`yes`, `-1` or none),
  `access` (only whether it is `no` or `private`) and `is_link`, beside the `kind`, `kind_detail`,
  `is_bridge` and `is_tunnel` the 2026-10-22 entry records. ADR 0091 is **Accepted**, 2026-11-20, by
  the owner on its pull request #2951. What still holds, unchanged: no name from any layer is read, no
  house number, and no OSM identifier; D-2.2 for route corridors; and D-3. This entry is a pointer
  and changes nothing else here.
- **2026-11-19** — **PROPOSED, pending the owner's ruling on
  [#2688](https://github.com/openzigs/onyourleft/issues/2688): a pitch's sport is kept in
  `worldCorridors`, and the world draws a pitch's lines and goals and a playground's structures.**
  The decoder kept a `landuse` polygon's `kind` alone. From this date `packages/map-features`
  (`schema.ts` §`KEY_SPORT`, §`PITCH_SPORTS`) also reads the `landuse` layer's `sport` key, and keeps
  it only on a `pitch` and only when it is `soccer`, `american_football`, `rugby_union`,
  `rugby_league`, `baseball`, `softball`, `tennis` or `basketball` (`LandUseFeature.sport`); any
  other value, several joined by `;`, or a sport on anything but a pitch is not kept. No name and no
  OSM identifier. `apps/web/src/game/world-data/corridor.ts` packs it (packed version 8,
  `CORRIDOR_READER_VERSION` 9, so a row of either build is read again by the other and no Dexie
  schema changes), and `park-fields.ts` draws, in the park dressing belt's one call and in its own
  budget term (`realistic-budget.ts` §`REALISTIC_PARK_FIELD_TRIANGLES`, 800), a pitch's lines and its
  goals, net, hoops or backstop by sport, and a playground's swing frame, slide and climbing frame.
  D-3.3's sentence reads, from this entry, as the earlier entry of this date left it, with
  *"land-use polygons with `kind`"* followed by *"and, on a pitch, its `sport`"*. What still stands,
  unchanged: D-3.1 to D-3.6, including that the store never leaves the device (D-3.5;
  `apps/web/src/transfer/world-corridor-not-exported.test.ts` now packs decoded sports too), D-4,
  and D-5.2: a goal or a swing frame is not a building, and none is drawn. **Status: proposed, in
  force only when the owner rules on #2688 and approves its screenshots and a moving-ride tablet
  frame check**; the PR is not to be merged before that, and this entry is to be corrected or
  struck there if the ruling differs.
- **2026-11-21** — **PROPOSED, pending the owner's ruling on
  [#2974](https://github.com/openzigs/onyourleft/issues/2974): the water lines kept include ditches
  and drains, and a water line running beside the route is drawn.** The 2026-11-15 entry for #2659
  dropped a `ditch` or a `drain` line at decode, because a road crosses one in a culvert. From this
  date `packages/map-features` (`schema.ts` §`WATER_LINE_KINDS`) keeps all five of the layer's line
  kinds, `river`, `stream`, `canal`, `ditch` and `drain`, as the same `WaterLineFeature`: its kind and
  its line, and nothing else. `schema.ts` §`BRIDGED_WATER_LINE_KINDS` names the three a road is
  bridged over, so a ditch or a drain still gets no bridge. `apps/web/src/game/waterways.ts`
  §`mappedChannels` draws a water line of any kind that runs beside the drawn road as a channel, its
  width, depth and banks by kind. `CORRIDOR_READER_VERSION` goes from 6 to 7, so a row of either
  build is read again by the other; the packed shape is unchanged, and no Dexie schema changes.
  D-3.3's sentence reads, from this entry, as the 2026-11-15 entry left it, with *"(river, stream or
  canal)"* replaced by *"(river, stream, canal, ditch or drain)"*. Swimming pools and fountains are
  the `water` polygons this ADR already keeps, with their `kind`; nothing new is kept for them, and
  they are drawn with their own look. What still stands, unchanged: everything the 2026-11-15 entry
  for #2659 left standing, D-3.5 included. **Status: proposed, in force only when the owner rules on
  #2974 and approves its screenshots and a moving-ride tablet frame check**; the PR is not to be
  merged before that, and this entry is to be corrected or struck there if the ruling differs.
- **2026-11-21** — **PROPOSED, pending the owner's approval on
  [#2975](https://github.com/openzigs/onyourleft/issues/2975): `pois` is read for its `kind`
  alone, and a footprint keeps the class of the POI it holds.** D-2.2 says *"`pois` and `places`
  are not read: they carry names"*, and the 2026-10-24 entry kept *"`pois` is not read"*. From
  this date `packages/map-features` reads the `pois` layer of the z15 tiles D-2.3 already fetches
  for **its `kind` and its point and nothing else**: the decoder looks up no other key of a POI, so
  its name, its brand, its `kind_detail` and its id are never decoded. A point whose `kind` is one
  of `schema.ts` §`POI_CLASS_OF_KIND`'s (sixty shop kinds, eight places to eat or drink, and
  `fuel`) is matched to the footprint that holds it, or to the nearest within 3 m (a shop, a café)
  or 30 m (a fuel station's forecourt), `poi-match.ts`; every other point is dropped unread, and
  **the point itself is never handed out or stored**. What is kept is one of three constants on
  the footprint, `shop`, `cafe` or `fuel` (`BuildingFeature.poi`), so D-3.3's sentence reads, from
  this entry, as the 2026-11-15 entries left it, with *"building footprint polygons with `kind`,
  `height` and `min_height`"* followed by *", and the class of the POI each holds — a shop, a café
  or a fuel station"*. `apps/web/src/game/world-data/corridor.ts` packs it (packed version 7,
  `CORRIDOR_READER_VERSION` 8, so a row of either build is read again by the other and no Dexie
  schema changes), and `footprint-buildings.ts` draws it: a shop front on a shop's or a café's
  footprint (a café's always with its awning), and an untyped footprint a fuel POI is matched to as
  the forecourt's open canopy. The world still names no place: the class is a kind of premises,
  never which one, as D-5.7's landmark flag is. What still stands, unchanged: D-2.1, D-2.3 to D-2.5
  (no tile is fetched that was not, and one module makes the read), D-3.1 to D-3.6, including that
  the store never leaves the device (D-3.5;
  `apps/web/src/transfer/world-corridor-not-exported.test.ts` now packs decoded POI classes too),
  D-4 and D-5.7. **Status: proposed, in force only when the owner approves #2975's screenshots and
  a moving-ride tablet frame check**; the PR is not to be merged before that, and this entry is to
  be corrected or struck there if the ruling differs.
- **2026-11-23** — **Superseded in part, for the open-world ride only, by
  [ADR 0096](0096-the-open-world-names-its-streets-on-the-road-and-in-the-junction-prompt.md)**
  ([#3052](https://github.com/openzigs/onyourleft/issues/3052)). The open world's area reader reads a
  `roads` street's `name`, bounded and cleaned, painting it on the road and naming the way in the
  junction prompt; D-2.2's no-name rule and D-5.7's *"no street name"* no longer hold there for
  street names. **Status: proposed**, in force only once the owner accepts ADR 0096. A route ride's
  corridor reads no name, and D-2.2 and D-5.7 stand for it word for word.
- **2026-11-26** — **Superseded in part, for the saved route ride only, by
  [ADR 0100](0100-a-saved-route-ride-names-the-street-it-is-on.md)**
  ([#3245](https://github.com/openzigs/onyourleft/issues/3245)). A route's corridor read asks for a
  `roads` street's `name`, cleaned as ADR 0096 D-1.3 says, and the store keeps it on the street
  (`n`, packed version 9, reader version 10) where the glyph atlas can paint it whole. A route ride
  paints the name of the street it is on, now and then. D-2.2's no-name rule, D-3.3's *"no name"*
  and D-5.7's *"no street name"* no longer hold for a street's name on a saved route. D-3.5 stands
  word for word: nothing in the store leaves the device. **Status: proposed**, in force only once the
  owner accepts ADR 0100; the pull request is not to be merged before that.
- **2026-11-26** — **The entry above for ADR 0100 is in force.** The owner accepted
  [ADR 0100](0100-a-saved-route-ride-names-the-street-it-is-on.md) on 2026-11-26 (*"Accept as
  proposed"*), and its pull request [#3261](https://github.com/openzigs/onyourleft/pull/3261)
  merged, so that entry's *"Status: proposed"* no longer holds. Recorded for
  [#3344](https://github.com/openzigs/onyourleft/issues/3344); D-3.5 still stands word for word.
- **2026-12-09** — **PROPOSED, pending the owner's tablet check on
  [#4065](https://github.com/openzigs/onyourleft/issues/4065): the 2026-11-15 #2658 entry's mapped
  lakes reach further.** That entry's *"(at most 240 m out)"* and *"its water 0.8 m under the road
  beside it"* read, from this entry: the shores the mask measured, out to the ground's last column
  (420 m), and its water 0.8 m under the lowest road within 100 m along the road of each point. Its
  *"runs beside the road for at least 300 m on one side"* now counts the whole run across a change
  between open water and wetland, and each piece of open water in it is drawn; and water is looked
  for wherever it begins on the ground, not only within 100 m of the road's edge
  (`apps/web/src/game/waterways.ts` §`mappedLakes`, §`MAPPED_WATER_REACH_METRES`). A lake's water is
  also drawn on the ground turned round a turning point, and the invented relief may fall but not
  rise on the mask's `water` where no lake is drawn (`landform.ts` §`onMappedWater`), so no hill
  stands on the map's sea. No record is added and no field is read
  that was not already: D-3.3's sentence is unchanged, and D-4 holds, with nothing read the world is
  exactly today's. **Status: proposed**, in force only when the owner approves #4065's tablet check;
  this entry is to be corrected or struck there if the ruling differs.
- **2026-12-13** — **D-1's *"Still true"* for ADR 0032 D-1 item 2, and D-3.6 where it says a
  stylised-world ride shows no credit, are superseded in part by [ADR 0112](0112-preset-routes-on-famous-us-roads-shipped-in-the-app-under-odbl.md)**, accepted that day
  ([#4334](https://github.com/openzigs/onyourleft/issues/4334)), for the built-in preset routes on
  famous US roads only. Each preset's line and heights are committed under ODbL 1.0, and a ride on
  a preset shows the OpenStreetMap credit for the whole ride in every world. What still stands,
  unchanged: D-2 and D-3.5, because a preset ships no corridor and its corridor, when the
  realistic world is chosen, is read and kept like any route's; and D-3.6's corridor key. This
  entry is a pointer and changes nothing here.
- **2026-12-14** — **ACCEPTED by the owner on 2026-12-14, on
  [#4365](https://github.com/openzigs/onyourleft/issues/4365): a `pois` point that is a traffic
  signal is kept as its kind and its point, and a light is drawn at the roadside for it.** The
  2026-11-21 entry for #2975 says a POI's *"point itself is never handed out or stored"*. From this
  date that holds for every POI but one kind: a point whose `kind` is `traffic_signals` (an OSM
  `highway=traffic_signals` node, which Protomaps v4 writes into `pois` at z15; measured on four
  downtown z15 tiles of `basemap-us-oyl-20261031` on 2026-12-14, 31 to 94 a tile) is kept by
  `packages/map-features` (`schema.ts` §`SIGNAL_KINDS`) as **that kind and its point and nothing
  else**: no name, `kind_detail` or id is decoded, a point in a tile's buffer is left to the tile
  that holds it, and at most 512 are kept a tile. `apps/web/src/game/world-data/corridor.ts` packs
  them (packed version 10, `CORRIDOR_READER_VERSION` 11, so a row of either build is read again by
  the other and no Dexie schema changes), and `apps/web/src/game/traffic-lights.ts` stands a light
  behind the kerb on the rider's right before each signal the route passes, drawn with a fixed
  look. **Scenery only**: nothing but the frame and the drawing reads a signal, and no rider, pacer,
  bot, score, announcer or trainer stops for one. D-3.3's sentence reads, from this entry, as the
  2026-11-21 entries left it, followed by *", and the traffic signals' points, each with its kind"*.
  The tile build is unchanged, and no paid service is added (ADR 0036). What still stands,
  unchanged: D-2.1, D-2.3 to D-2.5 (no tile is fetched that was not, and one module makes the read),
  D-3.1 to D-3.6, including that the store never leaves the device (D-3.5;
  `apps/web/src/transfer/world-corridor-not-exported.test.ts` now packs decoded signals too), D-4
  and D-5.7: the world still names no place. **Status: accepted 2026-12-14**: the owner approved
  this entry and the fixed look with the green lamp lit, and will judge the look on a tablet ride;
  the PR is not to be merged before a moving-ride tablet frame check.
- **2026-12-22** — **D-2.4 is superseded in part by
  [ADR 0116](0116-a-late-corridor-is-taken-up-while-the-ride-runs.md)**, on the owner's ruling of that
  day on [#4408](https://github.com/openzigs/onyourleft/issues/4408): a chosen route's read still
  running when its ride starts is no longer abandoned, and its corridor is drawn into that ride past
  what the rider can see. No read begins during a ride, and a save's read still stops for one. This
  entry is a pointer and changes nothing here.
