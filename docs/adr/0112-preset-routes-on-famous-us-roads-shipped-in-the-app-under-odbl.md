# ADR 0112: Preset routes on famous US roads — real names, lines drawn on our own basemap, heights from USGS 3DEP, shipped in the app under ODbL 1.0 for any solo ride

- **Status**: **Accepted, 2026-12-13**, by the owner, for the rulings of that day that
  [#4334](https://github.com/openzigs/onyourleft/issues/4334) quotes and D-12 records. The owner
  decided the rulings and agreed to an ADR written with those answers. The wording of the decisions
  that carry them out is the author's engineering reading. Each decision that goes beyond a ruling
  is marked *Author's reading*. The owner was told of them and confirmed them as written on
  2026-12-13 ([#4346](https://github.com/openzigs/onyourleft/pull/4346#issuecomment-7681643926)).
  Offering a closed preset in the lap race's course picker was dropped and stays undecided (D-8.1)
- **Date**: 2026-12-13
- **Deciders**: **the owner**, on the rulings of 2026-12-13 (D-12): about ten preset routes on
  famous US roads, built into the app; real route names and never an event's name; lines from
  OpenStreetMap under ODbL with no OSM id in the files; heights from USGS 3DEP and never from
  Copernicus; a trainer-length segment for three of the climbs; a ride records like any other while
  the preset stays built in; steep ramps ridden as they are; no closure or bicycle-rule notes; the
  Central Park loop as the suggested first ride, with the chooser grouping flat or rolling routes
  first and then climbs; and the final ten
- **Issue**: the epic [#4334](https://github.com/openzigs/onyourleft/issues/4334); the shared build
  [#4335](https://github.com/openzigs/onyourleft/issues/4335); one issue per route,
  [#4336](https://github.com/openzigs/onyourleft/issues/4336) to
  [#4345](https://github.com/openzigs/onyourleft/issues/4345)
- **Number**: **0112**. On 2026-12-13, `main` (`ce444cd1`) holds ADRs up to 0110, and
  `docs/agents/conventions.md` §7 gives 0111 as the next free number. **0111 is claimed** by the
  open pull request [#4323](https://github.com/openzigs/onyourleft/pull/4323)
  ([#3604](https://github.com/openzigs/onyourleft/issues/3604)), which adds
  `docs/adr/0111-…`. No open issue or pull request names 0112
- **Supersedes**, in part, and for the preset-route files of D-2 only:
  - [ADR 0064](0064-built-in-lap-race-circuits-shipped-in-the-app-under-odbl.md):
    - **D-1**, where it says the supersession covers *"the circuit files of D-2 only"* (already
      widened once by ADR 0065);
    - **D-6.2**, *"`ODbL-1.0` is admitted for that directory's JSON files and for nothing else"*;
    - **D-7.2**, USGS 3DEP *"as a source for these files only"*;
    - **D-8.1**, a built-in course *"is offered only in the lap race's course picker … and not
      offered for a free ride or a workout"*;
    - **D-9.2**, *"No coordinate and no place name in public text"* and *"a circuit's name is ours
      and is not a place name"*, for the place-name half only. The coordinate half stands;
  - [ADR 0032](0032-external-data-for-the-game-world.md) **D-1 item 2**, *"No dataset derived from
    an external source is committed for the game world"*, and the *"Still true"* that
    [ADR 0054](0054-towns-from-real-map-data.md) D-1's table gives it;
  - [ADR 0012](0012-data-licence.md) **D-4**, *"§4.6 is not the plan"*, for this one database, as
    D-4's last paragraph asks a successor to decide;
  - [ADR 0054](0054-towns-from-real-map-data.md) **D-3.6**, where it says a stylised-world ride
    shows no credit: a ride on a preset shows one in every world (D-5.3).

  Each gains one dated `## Amendments` entry pointing here, in this pull request (ADR 0013).
  [ADR 0056](0056-the-demos-shipped-map-under-odbl.md) is **not** superseded, because a preset
  ships no corridor (D-2.2). [ADR 0060](0060-the-lap-race-effort-distance-and-a-bounded-race-offset.md)
  D-1.5 (no other game's names) and D-11.3 (no built-in course in a room) are **not** superseded
- **Relates to**: ADR 0064 D-2 to D-10; [ADR 0065](0065-built-in-delivery-levels-shipped-in-the-app-under-odbl.md)
  (the same shape, for the Delivery levels); ADR 0054 D-2, D-3.5 and D-4;
  [ADR 0062](0062-we-build-our-own-basemap-archive-from-openstreetmap.md) (our own archive);
  [ADR 0004](0004-privacy-and-location.md) D; [ADR 0036](0036-a-self-hostable-instance-server-now.md)
  D-3 and D-7; [ADR 0015](0015-dependency-licences.md) D-2 and `ASSET004`;
  [ADR 0024](0024-offline-and-caching-posture.md) (the first-visit download)

---

## Context

### The rulings this records

The owner ruled on 2026-12-13, after a research pass of the same day on candidate roads, their data
sources and their licences. The rulings are quoted in the epic #4334 and listed in D-12. In short:
ship about ten preset routes on famous US roads so that a new rider has something to ride the first
time the app opens, for a free ride, an ERG workout and sim mode, not only a bot race.

### Why ADR 0064 does not cover them

ADR 0064 decided the lap race's built-in circuits. Three of its decisions conflict with these rulings:

- **Purpose.** D-8.1 offers a circuit only in the lap race's course picker, for a solo bot race,
  and *"not … for a free ride or a workout"*. A preset is for exactly those.
- **Names.** D-9.2 bans place names in public text and says a circuit's name *"is ours and is not a
  place name"*. A famous road is useful only under its real name, and the owner ruled for real names.
- **Scope of the admissions.** D-1, D-6.2 and D-7.2 admit a committed OpenStreetMap-derived
  dataset, `ODbL-1.0` and USGS 3DEP **for the circuit files only**. ADR 0065 widened them once, for
  the Delivery levels. A preset is a third database at a third directory.

The circuit file's shape (`circuit-file.ts`) also fixes a closed loop of 3 to 8 km. Most presets
run point to point over 15 to 60 km, and the one loop, Central Park, is about 9.8 km. That is a
file-format limit, not an ADR decision, so a new format (D-2) handles it.

### Why an ADR and not an amendment

An `## Amendments` entry may record that a fact has become false. It may not change a decision
(ADR 0013 D-3). Each item above is a decision, so this is a new ADR that supersedes them in part, as
ADR 0064 did for ADR 0032 and ADR 0012, and as ADR 0065 did for ADR 0064.

### What already exists

- **The circuit pipeline** (ADR 0064 D-7): an authoring script, run by hand outside CI, draws a
  line along the project's own basemap street lines and samples USGS 3DEP heights along it. The
  file carries the ODbL licence block and no OSM id, street name or place name.
  `LICENCE-ODbL.txt` sits beside the files, and `ASSETS.toml` names each one.
- **Lazy loading.** Circuits load through `import.meta.glob`, so each file is its own chunk,
  outside the entry chunk that PR #4224's ceiling measures. Whether those chunks are in the
  service-worker precache was not traced.
- **Coverage.** The basemap and terrain tiles cover the contiguous US. A road outside it has no
  realistic-world map data.
- **The trainer.** Simulated grade goes through the rider's difficulty setting and is clamped at
  40 % (`MAX_SIMULATED_GRADE_PERCENT`, `packages/domain/src/trainer/simulation.ts`).
- **Size.** The circuit files work out at about 2.8 KB raw and 0.7 KB gzip per km. Ten presets come
  to about 330 km in total, roughly 0.9 MB raw and 240 KB gzip, all in lazy chunks. This is an
  estimate. #4335 measures it.

---

## Decision

### D-1 — What this supersedes, and what still holds

| Decision | After this ADR |
|---|---|
| ADR 0064 **D-1**, ADR 0032 **D-1 item 2** and ADR 0054 D-1's *"Still true"* | **Superseded for the preset files of D-2 only.** They are committed (D-6). Nothing else derived from an external source is committed beyond the circuits, the levels and these. ADR 0032 D-1 items 1 and 3 still hold |
| ADR 0012 **D-4**, *"§4.6 is not the plan"* | **Superseded for this one database**: §4.6 a, the entire database (D-4) |
| ADR 0064 **D-6.2** and **D-7.2** | **Widened**: `ODbL-1.0` is admitted at the presets' directory too, and USGS 3DEP is their height source (D-6, D-7) |
| ADR 0064 **D-8.1** | **Superseded for presets**: a preset is offered for any solo ride on a route (D-8.1). Circuits keep D-8.1 as written |
| ADR 0064 **D-8.2** (not copied into the rider's records) | **Unchanged, and applied to presets** (D-8.2) |
| ADR 0064 **D-9.2** | **Superseded for presets, place names only.** A preset's real name may appear in the app and in public text, and, as the author's reading, so may the places that describe its start, end and region (D-9.2). No coordinate appears in public text, for presets as for circuits |
| ADR 0064 D-9.1 and D-9.3, D-2.1's no-OSM-id rule, and D-4.3, D-5, D-6.3 and D-6.4 | **Unchanged, and applied to presets** |
| ADR 0054 **D-3.6** (the credit keyed on the corridor) | **Extended, and superseded in part**: a ride on a preset shows the credit in every world (D-5.3) |
| ADR 0056, every decision | **Unchanged.** A preset ships no corridor (D-2.2), so D-2.4 is not reached |
| ADR 0060 D-1.5 and D-11.3 | **Unchanged.** No other game's version of a road is traced or recreated, and a preset is never a room's course |

### D-2 — What is shipped: each preset's line, heights and segments, and no corridor

1. **One plain JSON file per preset**, in a format of its own, versioned, separate from the circuit
   format. Each file holds:
   - the ordered points (latitude, longitude, height), point to point, or closed for a loop;
   - a stable preset id, the route's real name (D-9.2), its length, and whether it is a loop;
   - its trainer segments, if any (D-3);
   - the heights' source and resolution (D-7.2);
   - the ODbL licence block of ADR 0064 D-3.2.

   It holds **no OSM identifier** (the owner's ruling), no street name, no address, no owner, no
   route id and no device time. The name is the owner's choice of the road's name in common use,
   not a value read from OpenStreetMap.
2. **No corridor is shipped.** With the realistic world chosen, a preset's corridor is read from the
   configured archive as any route's is (ADR 0054 D-2), and with no archive reachable the world is
   procedural (ADR 0054 D-4). The corridor key is a reserved namespace that no route id can carry,
   as ADR 0064 D-2.2 does for `circuit:`. #4335 names it and tests it. *Author's reading.*
3. **Loading.** Each file loads lazily as its own chunk, outside the entry chunk. #4335 states
   whether the chunks are in the precache, and the total size. A ceiling on that size, if one is
   needed, is proposed in #4335's pull request for the owner. *Author's reading.*

### D-3 — Trainer segments

1. **Mount Blue Sky, Mount Lemmon and Hurricane Ridge ship the full climb plus a shorter
   trainer-length segment** (the owner's ruling). No other preset has one.
2. **A segment is a named start and end distance along the same file's line**, not a second copy of
   the points, so it adds no ODbL data and cannot drift from its route. The chooser offers it
   beside its full route, and a ride on it starts and ends at its distances. *Author's reading.*
3. Each segment's start or end is proposed in its route issue's pull request, with the measured
   length and climbing, and the owner approves it there. *Author's reading.*

### D-4 — Licence: ODbL 1.0, with §4.6 a

ADR 0064 D-3 and D-4 apply to the preset files unchanged, with "circuit" read as "preset":

- each line is treated as a Derivative Database of OpenStreetMap, Publicly Conveyed under ODbL 1.0
  (§4.4 a.i);
- the licence travels inside each file and in the `LICENCE-ODbL.txt` beside them (§4.2 b);
- nothing incompatible is added (§4.4 d). The names are common geographic names, and the heights
  are public domain (D-7);
- the files themselves are the §4.6 a offer, and the build carries its own compliance;
- a screenshot or video of a ride on a preset that is published outside the app carries the
  presets directory's repository URL beside the credit.

### D-5 — Attribution

1. **The chooser** shows `© OpenStreetMap contributors` (`OSM_ATTRIBUTION`, never a copy) beside
   the presets, with a link to, or placed beside a link to, the §4.3 notice.
2. **The credits screen** adds the presets' files under ODbL 1.0, with a link to the notice copied
   into `apps/web/public/licences/`, and a courtesy credit for USGS 3DEP.
3. **The ride screen shows the credit for the whole of a ride on a preset, in every world**, as ADR
   0064 D-5.3 does for a circuit. `docs/odbl.md` lists the new database.

### D-6 — Committed, at one more path

1. **The files are committed** under one directory of `apps/web`, which #4335 names, with
   `LICENCE-ODbL.txt` beside them. They are data: no SPDX header, and **never under
   `packages/`**.
2. **`ODbL-1.0` is admitted at that directory**, beside the circuits' and the levels'. Each file is
   named in `ASSETS.toml`, so `ASSET002` to `ASSET004`, `ASSET006` and `ASSET007` apply.
3. **A digest per file** is recorded with the archive build it was drawn from (ADR 0064 D-6.3).
4. **Tests that draw or screenshot a ride use a synthetic fixture preset** (ADR 0064 D-6.4). A test
   may read the real files to check their shape and their licence fields.

### D-7 — Where the line and the heights come from

1. **The line is drawn on our own archive's street lines** by an authoring script that a developer
   runs by hand outside CI (ADR 0064 D-7.1's method), between a start and an end the route issue
   sets. Route relations may help an author find the right ways. Their ids never enter a file.
2. **The heights come from USGS 3DEP** (the owner's ruling), sampled once along the line at
   authoring, with the resolution recorded in the file. 3DEP is public domain.
3. **Never Copernicus-derived heights** (the owner's ruling; ADR 0064 D-7.3). That includes the
   in-app terrain archive, which mixes sources including Copernicus GLO-30, so it is never baked
   into a preset file.
4. **Never a GPX from another service.** Routes uploaded to ride-tracking and route-planning
   services are under terms that forbid redistribution, and a planner's line snapped to a map is
   derived data (ADR 0056 D-7.4). They may be read for statistics only. *Author's reading of the
   research of 2026-12-13.*

### D-8 — Where a preset is offered, and what a ride on one records

1. **A preset is offered wherever a rider picks a route for a solo ride**: a free ride, an ERG
   workout and sim mode (the owner's ruling), and the other solo modes that already take a rider's
   route (*author's reading*). A preset is **never** a room's course and never in a room's course
   list (ADR 0060 D-11.3). Whether a closed preset is also offered in the lap race's course picker
   is not decided here: ADR 0060 D-11.2 puts that to the owner.
2. **A ride on a preset records like any other ride** (the owner's ruling). It saves as an activity,
   like a ride on the rider's own route, private by default (ADR 0004), and names the preset by its
   stable id. Whatever a ride on a rider's own route records today, a ride on a preset records too.
   #4335 states what that is.
3. **The preset itself stays built in** (the owner's ruling). It is not saved as a `RouteRecord`,
   not synced to an instance, not in *export everything* and not in a shared route, as ADR 0064
   D-8.2 holds for circuits. So no instance and no rider export becomes a copy of the database.
4. **It works with no instance.** The files are part of the app. `no-network.test.ts` is not
   widened.

### D-9 — Names, places and privacy

1. **Real route names, never an event's name** (the owner's ruling). The ten names are in D-11. An
   organised ride's or race's name appears nowhere: not in a file, the app, an issue or a pull
   request. A state tourism slogan carried on a road's OSM route is not used either. *Author's
   reading.*
2. **D-9.2 of ADR 0064 is superseded for presets, for place names.** A preset's name may appear in
   the app, in issues, in pull requests, in commits and in `docs/` (the owner's ruling). So may the
   places that describe its start, end and region (a town, a park, a pass). *Author's reading.*
   **No coordinate appears in public text**:
   the files' points are the only coordinates, for presets as for circuits. Nothing here changes
   ADR 0064 D-9.2 for circuits, or the rule for any other ride's place names.
3. **Every preset runs on public roads** and is chosen by the owner (ADR 0064 D-9.1 holds).
4. **An error about a preset names the field and the constraint, never the value** (ADR 0004 D).

### D-10 — The ride itself: steep ramps, no notes, the first ride and the chooser's order

1. **Steep ramps are ridden as they are** (the owner's ruling). A file's grade is never smoothed or
   capped to suit a trainer. Across a bridge or a tunnel mapped in the archive, the heights are
   ramped linearly between the structure's two ends, which corrects the bare-earth elevation model
   (under a bridge its ground is the valley floor, and over a tunnel it is the hillside) and is not
   smoothing, and a preset follows its real road and never drops a tunnel from its line. *Author's
   reading.* The rider's existing trainer-difficulty setting applies, and the trainer safety rules,
   the 40 % clamp included, are **unchanged**. No trainer-command code changes for presets.
2. **No real-world closure, permit or bicycle-rule note** appears in the app for any preset (the
   owner's ruling).
3. **The Central Park loop is the suggested first ride** for a new rider (the owner's ruling).
4. **The chooser lists the presets grouped as flat or rolling first, then climbs** (the owner's
   ruling).

### D-11 — The ten presets

The owner's final ten. Each route's facts, its segment and its acceptance criteria are in its issue.

| # | Preset | Group | Segment | Issue |
|---|---|---|---|---|
| 1 | Mount Diablo (South Gate, CA) | Climb | none | [#4336](https://github.com/openzigs/onyourleft/issues/4336) |
| 2 | Mount Lemmon (AZ) | Climb | yes | [#4337](https://github.com/openzigs/onyourleft/issues/4337) |
| 3 | Mount Blue Sky (CO) | Climb | yes | [#4338](https://github.com/openzigs/onyourleft/issues/4338) |
| 4 | Hurricane Ridge (WA), in place of Haleakalā, which lies outside the map and terrain tiles | Climb | yes | [#4339](https://github.com/openzigs/onyourleft/issues/4339) |
| 5 | Tunnel of Trees, M-119 (MI) | Flat or rolling | none | [#4340](https://github.com/openzigs/onyourleft/issues/4340) |
| 6 | Natchez Trace Parkway, Tennessee section | Flat or rolling | none | [#4341](https://github.com/openzigs/onyourleft/issues/4341) |
| 7 | Brasstown Bald (GA) | Climb | none | [#4342](https://github.com/openzigs/onyourleft/issues/4342) |
| 8 | Central Park loop (NYC), the suggested first ride | Flat or rolling | none | [#4343](https://github.com/openzigs/onyourleft/issues/4343) |
| 9 | Kancamagus Highway (NH) | Flat or rolling | none | [#4344](https://github.com/openzigs/onyourleft/issues/4344) |
| 10 | Chuckanut Drive (WA), in place of Going-to-the-Sun Road: this balances five climbs against five flat or rolling routes, and Blue Sky already covers the high Rockies | Flat or rolling | none | [#4345](https://github.com/openzigs/onyourleft/issues/4345) |

### D-12 — The owner's rulings of 2026-12-13

1. Ship about 10 preset routes on famous US roads, built into the app, so that a new rider has
   something to ride the first time they open it. They are for free rides, ERG and sim, not only
   bot races (D-8.1).
2. Use real route names, such as "Mount Lemmon". Do not use the name of an organised event (D-9.1).
3. Draw each route's line from OpenStreetMap under ODbL, with attribution and a notice file, the
   same way the lap circuits do. Put no OSM ids in the files (D-2.1, D-4 to D-7).
4. Take heights from USGS 3DEP (public domain). Do not use Copernicus-derived heights (D-7).
5. For Mount Blue Sky, Mount Lemmon and Hurricane Ridge, ship the full climb plus a shorter
   trainer-length segment (D-3).
6. A ride on a preset records like any other ride. The preset itself stays built in and does not
   become one of the rider's saved routes (D-8.2, D-8.3).
7. Steep ramps are ridden as they are, with the rider's existing trainer-difficulty setting
   applying. Trainer safety rules are unchanged (D-10.1).
8. No real-world closure or bicycle-rule notes in the app (D-10.2).
9. The Central Park loop is the suggested first ride for a new rider, and the chooser lists the
   presets grouped as flat or rolling first, then climbs (D-10.3, D-10.4).
10. The final ten (D-11).

### D-13 — This is not a legal opinion

ADR 0012 D-6's rule and ADR 0064 D-10's, for the same reason: no lawyer was consulted. Whether any
of the ten names is a registered mark in a class that reaches an app was not searched.

---

## Consequences

### What this enables

- **A new rider can ride at once**: ten routes and three segments, with no saved route, no import
  and no instance. The Central Park loop is offered first.
- **#4335 and the ten route issues can be built** against a written decision.

### What this costs

- **A third committed OpenStreetMap-derived database**, about 330 km of line, in the permanent
  history and in every release. §4.2, §4.3, §4.4 and §4.6 bind each release for as long as the
  files ship.
- **Real place names in public text** for these routes. The rest of the project's public-text rule
  is unchanged, so a reviewer must tell a preset's name apart from any other place name.
- **A few hundred KB of lazy chunks**, and possibly a larger first-visit download if the chunks are
  precached (#4335 measures it).
- **A redraw after an archive refresh is a new commit**, as for circuits.
- **Some trainers cannot deliver a 20 % ramp as resistance.** The ruling keeps the ramps. The
  difficulty setting is the rider's lever.

### Constraints this places on other work

| Issue | Constraint |
|---|---|
| [#4335](https://github.com/openzigs/onyourleft/issues/4335) | D-2 to D-10: the format, the loader, segments as ranges, the chooser's grouping and first ride, solo use only, nothing copied into the rider's records, the corridor namespace, the credits, the fixture preset, and no trainer-code change |
| [#4336](https://github.com/openzigs/onyourleft/issues/4336) to [#4345](https://github.com/openzigs/onyourleft/issues/4345) | D-6 and D-7 for each file, D-3 for the three segments, D-9 for names, D-10 for grades and notes, and an owner ride check |
| ADR 0064, ADR 0032, ADR 0054 and ADR 0012 | Each gains one appended entry under ADR 0013 pointing here, in this pull request |

---

## What would make this ADR wrong

- **A preset is offered as a room's course.** That is ADR 0060 D-11.3 and needs a superseding ADR
  first.
- **A preset is saved as a `RouteRecord`, synced or exported as a route.** That reverses D-8.3 and
  engages ADR 0036 D-3 (c) and (d).
- **A name's holder objects**, or one of the ten names turns out to be a registered mark in a class
  that reaches an app. The name changes, by a new ruling.
- **USGS 3DEP's terms or the OSMF's guidance change.** The dates above are there for that reason.

## Sources

| What | Where | Read |
|---|---|---|
| The owner's rulings | The epic [#4334](https://github.com/openzigs/onyourleft/issues/4334) | 2026-12-13 |
| The circuit format, pipeline and loading | `apps/web/src/game/circuits/`, ADR 0064 | 2026-12-13 |
| The entry-chunk ceiling | PR [#4224](https://github.com/openzigs/onyourleft/pull/4224), `apps/web/tools/bundle/entry-size.ts` | 2026-12-13 |
| USGS 3DEP: *"All 3DEP products are public domain"* | <https://data.usgs.gov/datacatalog/data/USGS%3A77ae0551-c61e-4979-aedd-d797abdcde0e> | 2026-12-13 |
| ODbL 1.0, verbatim | ADR 0056's Context, read first-hand from <https://opendatacommons.org/licenses/odbl/1-0/> | 2026-10-24 |

---

## Amendments

Appended under [ADR 0013](0013-adr-amendments.md). Nothing above this line has been edited.

- **2026-12-13** — **The owner ruled on three points of the shared build**
  [#4335](https://github.com/openzigs/onyourleft/issues/4335), whose pull request is
  [#4352](https://github.com/openzigs/onyourleft/pull/4352):
  1. **D-2.3's size ceiling.** Each preset file may be at most **512 KiB** and the files together
     at most **2 MiB**, counted as the raw bytes committed. Rule `PRESET001` enforces it.
  2. **Where D-8.2's link from a ride to the preset it rode is built.** The owner ruled that it is
     built in [#4351](https://github.com/openzigs/onyourleft/issues/4351), which saves the ridden
     route's or preset's id on the activity, and not in #4335. D-8.2 itself is unchanged.
  3. **The wording of the chooser and of the credits** (D-5, D-10.4) was approved as written.

- **2026-12-15** — **The clamp named in Context and D-2 is now 25 %, not 40 %.** ADR 0087's
  amendment of this date lowered `MAX_SIMULATED_GRADE_PERCENT` to 25 % and walks every grade write
  at most 2 % a second, for presets as for every route. A preset's trainer path is still the
  ordinary route ride's; this entry is a pointer, and the body above is not edited.
- **2026-12-20** — **D-8.1's sentence that a preset *"is never a room's course and never in a
  room's course list (ADR 0060 D-11.3)"* is superseded by
  [ADR 0115](0115-every-built-in-course-may-be-a-rooms-course.md)**
  ([#4590](https://github.com/openzigs/onyourleft/issues/4590)), **Accepted** by the owner on that date, on their ruling of the same day: *"All courses should allow group rides."* A preset, and each of its trainer segments, may
  be a room's course. The room names it by its `preset:` id; no instance is sent or holds its file,
  so **D-8.3 is kept**, and the credit of D-5 is shown in the room's route list and on the ride. The
  *Unchanged* row for ADR 0060 D-11.3 in this ADR's table, and the last entry of *What would make
  this ADR wrong*, describe the rule as it was until this date. This entry is a pointer; the body
  above is not edited.
