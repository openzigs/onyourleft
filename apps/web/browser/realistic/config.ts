// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the owner's realistic page draws, read from its URL — ADR 0026 D-12.
 *
 * The page is `browser/realistic.html`, built only by `vite.browser.config.ts`
 * and never by the product's own config, which is what makes it the one place
 * the realistic world can be reached until
 * [#475](https://github.com/openzigs/onyourleft/issues/475) offers it to a
 * rider. It rides the product's own renderer along `route.ts`, with the
 * product's quality ladder deciding the rung from frame times the way
 * `GameView` does.
 *
 * | parameter | what | values |
 * |---|---|---|
 * | `world` | which world the ride starts in | `realistic` (default), `stylised` |
 * | `rung` | which rung of that world's ladder it starts on — any of the realistic ladder's six (#4933), and the stylised ladder's five; `5` is REFUSED with `world=stylised` | `0` (default), `1`, `2`, `3`, `4`, `5` |
 * | `ladder` | whether the ladder may move the rung | `1` (default), `0` to hold it |
 * | `seconds` | how long a measurement window is | default 30 |
 * | `soak` | minutes to keep riding, one sample a minute | default 0 |
 * | `at` | hold the rider still this far along the route, for a screenshot | metres |
 * | `clock` | #4388: the second of the ride's clock a held frame is drawn at, which is the moment the field animals are held at (`field-life-motion.ts`), for stills of one frame at several moments. REFUSED without `at`: a ridden page's clock runs | seconds, at least 0; default 0 |
 * | `panel` | the on-screen controls | `1` (default), `0` for a clean screenshot |
 * | `layers` | layers switched OFF, for their share of the GPU (#616) | `-sky`, `-surfaces`, `-vegetation`, `-impostors`, `-structures`, `-water`, `-riders`, `-grounding`, comma-separated; default none |
 * | `levers` | #619's levers switched OFF, for a before/after pair at one rung — since #622 its air and since #1274 its crag, for a by-eye pair, since #1294 the generated firs, for both (#1283's own lever, the generated trees, went with the scanned broadleaves in #1293), since #1523 the ground blend and the road wear, for a cost pair, #1523's bounds on both, for a before/after pair, since #1534 the villages' cleared ground, for both, since #1523 the firs' depth pre-pass, for a before/after pair, since #1541 the people, for both, since #1542 the countryside's planting, field boundaries, ground clutter, broken roadside hedge and small stones, for both, since #1622 the holiday decorations, for any `date` without its holiday, since #1659 the mapped windows' reveals, for both, since #1658 the mapped walls' overhang shadows, for both, since #1634 the urban class (an untagged footprint's storeys), for both, since #1660 the split roofs of L-, T- and U-shaped houses, for both, since #1782 the mapped houses' US archetypes, for both, since #1785 the archetypes' roof variants, for both, since #1786 the archetypes' dormers, for both, since #1784 the archetypes' porches and eaves, for both, since #1783 the commercial and multi-family archetypes, for both, since #1790 the mapped roof shapes, roof directions and storeys, for both, since #1791 the mapped building type, for both, since #2021 the mapped places of worship's steeples, for both, since #1794 the mapped churches' naves and spires, for both, since #1795 the mapped town halls and schools, for both, since #2023 the untagged footprints' inferred garages and sheds, for both, since #2024 their inferred barns and pole buildings, for both, since #2026 their inferred shops, for both, since #2975 the map's shops, cafés and fuel stations, for both, since #1792 the mapped colours and materials, for both, since #1793 the mapped houses' start years, for both, since #1661 the mapped facades' weathering, for both, since #1663 the mapped facades' lintels, quoins and string courses, for both, since #1626 the mapped doors' winter wreath, for a cost pair, since #1662 the rooms behind mapped glass, for both, since #1665 the village lots' weathering and rooms, for both, since #545 the trees' fade near the camera, for a by-eye pair, since #1274 the roadside models (the lamp posts and the gantries' barriers), for a by-eye pair, since the owner's ruling of 2026-11-05 on #1274 a village's litter and the chain-link fence, for a by-eye pair, since #2685 the golf courses' and cemeteries' ground and what stands on it, for a by-eye pair, since #2972 the mapped footways and zebras, for both, since #2973 the mapped streets off the route, for both, since #3251 the house models' style by setting, for both, and since #3278 the parked cars on the mapped driveways, aprons and side streets, for both, since #3283 the pacer, for a by-eye pair of the moving cars, and since #3286 the cows, sheep and bales on the mapped meadows and farmland, for both, and since #2389 the course dressing, for both, and since #4631 the rule that keeps trees off the footways and pavements, for a by-eye pair, and since #4639 the realistic world's look (the clear day's light and the grade), the road's own hue and the surfaces' variation, for both, since #4682 the shade worked out on the device, for both, since #4750 the sky drawn after the world, for a before/after pair, and since #4860 the route's own season, for a holiday with every leaf up | `-foliage-order`, `-texture-bias`, `-air`, `-crag`, `-generated-trees`, `-generated-conifers`, `-ground-blend`, `-road-wear`, `-surface-bounds`, `-settlement-clearing`, `-fir-prepass`, `-people`, `-land-planting`, `-land-boundaries`, `-ground-clutter`, `-hedge-breaks`, `-small-stones`, `-decorations`, `-dressing`, `-window-reveals`, `-overhang-shadows`, `-urban-class`, `-split-roofs`, `-house-archetypes`, `-roof-variants`, `-dormer-variants`, `-archetype-porches`, `-commercial-archetypes`, `-mapped-roof-shape`, `-building-type`, `-steeples`, `-landmark-churches`, `-landmark-civic`, `-inferred-outbuildings`, `-inferred-barns`, `-inferred-commercial`, `-map-pois`, `-mapped-paint`, `-start-year`, `-weathering`, `-facade-trims`, `-facade-wreath`, `-window-rooms`, `-lot-realism`, `-near-tree-fade`, `-roadside-models`, `-litter`, `-chain-link`, `-park-dressing`, `-footways`, `-nearby-streets`, `-house-styles`, `-pacer`, `-parked-cars`, `-field-life`, `-walked-ground`, `-clear-light`, `-tarmac-hue`, `-surface-variation`, `-shade`, `-sky-last`, `-nature`, comma-separated; default none |
 * | `facing` | which way the route is turned, relative to the sun (#702, `route.ts` §"Which way it faces") | `sun`, `away`; default the route unturned, which looks 110° to 160° away from the sun |
 * | `town` | ride through a mapped town instead of `route.ts`' road (#1581): `footprint-fixtures-testing.ts` §`mixedTownFixture`'s mixed footprints, planned, drawn and lotted as a ride's corridor is, from 900 m to 2 100 m; since #1585 `richmond`, `footprint-fixtures-testing.ts` §`richmondStreetFixture`'s narrow lots drawn as house models beside square ones drawn as extrusions, from 900 m to 1 500 m; since #1542 `countryside`, `footprint-fixtures-testing.ts` §`countrysideFixture`'s fields, woods and a park, from 900 m to 2 100 m, for #1542's levers; since #1635 `terrace`, `footprint-fixtures-testing.ts` §`terraceStreetFixture`'s rows of terraced houses, from 900 m to 2 100 m, with `levers=-urban-class` its control; since #1636 `city`, `testing/urban-fixtures.ts` §`cityCentreFixture`'s city centre, its route-facing ground floors shop fronts and a nine-storey tower a curtain wall, from 900 m to 2 100 m; since #1637 `city-street`, `footprint-fixtures-testing.ts` §`cityStreetscapeFixture`'s city centre, its street and its terraced blocks, from 900 m to 2 100 m, whose before is `levers=-urban-class`; since #1782 `houses`, `footprint-fixtures-testing.ts` §`houseStreetFixture`'s street of each US house archetype in turn and its rural farmhouses, from 900 m to 2 100 m, whose before is `levers=-house-archetypes`; since #1783 `commercial`, `footprint-fixtures-testing.ts` §`commercialStreetFixture`'s main street of brick blocks and its strip of stores and garden apartments, from 900 m to 2 700 m, whose before is `levers=-commercial-archetypes`; since #1790 `roofs`, `footprint-fixtures-testing.ts` §`mappedRoofStreetFixture`'s street of houses each tagged with a `roof:shape`, a roof direction or `building:levels`, from 1 000 m to 1 500 m, whose before is `levers=-mapped-roof-shape`; since #1791 `typed`, `footprint-fixtures-testing.ts` §`typedStreetFixture`'s street of a footprint for each mapped building type — a house, a bungalow, a terrace, apartments, garages, a shed, a barn, a shop, a warehouse, a church and a school — from 900 m to 1 900 m, whose before is `levers=-building-type`; since #2023 `untagged`, `footprint-fixtures-testing.ts` §`untaggedStreetFixture`'s street of untagged footprints behind and beside houses — garages and sheds the rule infers, and the footprints it must not — from 1 000 m to 2 100 m, whose before is `levers=-inferred-outbuildings`, and since #2024 its rural stretch of barns, a pole building and the footprints that rule must not call, from 2 150 m to 2 950 m, whose before is `levers=-inferred-barns`, and since #2026 its main street of big untagged footprints, from 380 m to 720 m, whose before is `levers=-inferred-commercial` (the page rides from 900 m: hold `at` on them); since #1792 `painted`, `footprint-fixtures-testing.ts` §`mappedPaintStreetFixture`'s street of houses each tagged with a `building:material`, a `roof:material`, a `building:colour` or a `roof:colour`, from 1 000 m to 1 500 m, whose before is `levers=-mapped-paint`; since #1793 `dated`, `footprint-fixtures-testing.ts` §`datedStreetFixture`'s rural road of houses each tagged with a start year, from 1 700 m to 2 100 m, whose before is `levers=-start-year`; since #1794 `churches`, `footprint-fixtures-testing.ts` §`churchStreetFixture`'s street of mapped churches — a rectangle, an L, a cross, one whose mapped height is its spire's, a wide one, and a chapel and a triangle a nave does not fit — from 1 000 m to 1 450 m, whose before is `levers=-landmark-churches`; since #1795 `civic`, `footprint-fixtures-testing.ts` §`civicStreetFixture`'s street of mapped town halls and schools — a hipped and a flat-roofed town hall, a school, and a small town hall and a thin school the block does not fit — from 1 000 m to 1 300 m, whose before is `levers=-landmark-civic`; since #1274 `grounds`, `footprint-fixtures-testing.ts` §`fencedGroundsFixture`'s industrial estate, school, pitches and fields, from 900 m to 2 100 m, whose before is `levers=-chain-link`; since #2362 `level`, the synthetic fixture level (`delivery/levels/fixtures/fixture-level.json`), its line and its own file's footprints drawn as a ride on a level draws them, from 900 m to 2 000 m, for Delivery's frame on a level (`realistic-delivery.browser.spec.ts`); since #2685 `parks`, `footprint-fixtures-testing.ts` §`parksFixture`'s golf course, cemeteries and a plain park, from 900 m to 2 100 m, whose before is `levers=-park-dressing`; since #2660 `rail`, `footprint-fixtures-testing.ts` §`railFixture`'s level crossings at 1 200 m and 1 700 m and a railway on a bridge at 2 000 m, which has none, and since #3270 a bridge mapped short at 600 m and a double track at 800 m; since #2696 `yards`, `footprint-fixtures-testing.ts` §`yardsFixture`'s houses each touching a garden, a lawn, a village green and allotments, kept, and one touching a park, dropped, from 1 000 m to 1 240 m; since #2972 `footways`, `footprint-fixtures-testing.ts` §`footwaysFixture`'s suburb of sidewalks both sides, a cycleway and a zebra crossing at 1 200 m, from 950 m to 1 550 m, and its park's path, footway and steps on the left from 1 650 m to 2 150 m, whose before is `levers=-footways`; since #2973 `streets`, `footprint-fixtures-testing.ts` §`neighbourhoodFixture`'s grid of streets, houses, driveways and a parking aisle, from 900 m to 2 100 m, whose before is `levers=-nearby-streets`; since #2974 `water`, `footprint-fixtures-testing.ts` §`waterFixture`'s stream, river and ditch beside the road, a drain across it, and back-garden pools and a fountain, from 900 m to 2 100 m; since #2695 `tracks`, `footprint-fixtures-testing.ts` §`tracksFixture`'s farm track at 1 100 m, bridleway at 1 250 m and a tarmac street at 1 400 m, the control; since #2975 `pois`, `footprint-fixtures-testing.ts` §`poiStreetFixture`'s street of footprints the map's POIs make a shop, a café or a fuel station — a shop, a café, their untyped twin with none, two fuel stations' canopies, a `retail` kiosk, a footprint too big for a canopy, a house and a garage that keep their looks, and a block of flats with a café below — from 1 000 m to 1 600 m, whose before is `levers=-map-pois`; since #2688 `fields`, `footprint-fixtures-testing.ts` §`fieldsFixture`'s soccer pitch, baseball diamond, tennis and basketball courts, playground and a pitch with no sport, from 1 000 m to 1 650 m, whose before is `levers=-park-dressing`; since #3252 `scenery`, `footprint-fixtures-testing.ts` §`sceneryFixture`'s allotments, park, houses beside a highway, fields and woods — every setting `scenery-plan.ts` names, a timber fence, a noise barrier and since #3320 a garden’s clipped hedge — from 900 m to 2 300 m; since #3287 `settings`, `footprint-fixtures-testing.ts` §`settingsFixture`'s road of lots through a rural stretch to 1 100 m, a suburban one to 1 600 m and a commercial one to 2 100 m, for the stylised world's buildings by setting (`world=stylised`, `at=1000`, `at=1300` and `at=1800`); since #3286 `pasture`, `footprint-fixtures-testing.ts` §`pastureFixture`'s meadow, grassland and arable fields with a wood between, from 900 m to 2 200 m, whose before is `levers=-field-life`; since #4643 `skyline`, `testing/urban-fixtures.ts` §`skylineFixture`'s open farmland to 1 300 m and a city beyond it, low at its edge and 70 m high in the middle at 1 900 m, for the town in the distance (`at=500` and `at=900`) | `mixed`, `richmond`, `countryside`, `terrace`, `city`, `city-street`, `houses`, `commercial`, `roofs`, `typed`, `untagged`, `painted`, `dated`, `churches`, `civic`, `grounds`, `level`, `parks`, `rail`, `yards`, `footways`, `streets`, `water`, `tracks`, `pois`, `fields`, `scenery`, `settings`, `pasture`, `skyline`; default none |
 * | `date` | the rider's local day the ride starts on (#1622), in either world: its holiday (`season.ts` §`holidayOn`) and the route's season. A malformed or impossible day is REFUSED | `YYYY-MM-DD`; default this device's own day |
 * | `decorations` | #1624's probe: one small box on every decoration anchor of every village in reach, for either holiday, in place of the product's table (`decorations.ts` §`HOLIDAY_DECORATIONS`: since #1625 Halloween's pumpkins, and nothing yet for winter lights). Pair it with a `date` in a holiday and `route=village`; `levers=-decorations` is its control | `probe`; default the product's table |
 * | `place` | where every road is ridden (#1623), for the route's own season: `south`, the same road mirrored into the southern hemisphere; `nordic`, far enough north that a winter's snow lies to sea level (`route.ts` §`PLACES`) | `south`, `nordic`; default 51.5° N, every road where it was |
 * | `route` | which of `route.ts`' roads is ridden (#1559): absent, the valley road every Part Z and Part AH row was taken on; `village`, `route.ts` §`villageRoute`, a level road through two villages, for validation 0002 AE2 (`at=820` holds the first one's church and shops in frame); since #1996 `out-and-back`, `route-fixtures-testing.ts` §`outAndBackRoute`, a road ridden out and back again, turning at half its length (`at=1475` holds the turning point 30 m ahead, `at=1512` just past it); since #3279 `signs`, `road-signs-fixtures-testing.ts` §`climbBendRoute`, an 8 % climb, a level top and a tight bend (`at=380` holds the climb's sign ahead, `at=1000` the summit board, `at=1600` the chevrons); since #4703 `reversal`, `route-fixtures-testing.ts` §`reversalRoute`, a road that turns back at ONE point 1 000 m along it, through `turn`'s degrees. Refused beside `town`, which is a road of its own | `village`, `out-and-back`, `signs`, `reversal`; default none |
 * | `turn` | #4703: how sharply `route=reversal` turns back, in whole degrees, to the right, or to the left below nought. REFUSED without that road, and outside 90 to 179 either way: 180 has no hand | `163`, `-163`; default `172` |
 * | `delivery` | #1815: a Delivery round's worst case on every frame, for the two village ceilings (`realistic-budget.ts` §`DELIVERY_VILLAGE_DRAW_CALLS`): this many parcels, house markers and obstacles each, placed on the road ahead of the rider (`realistic/delivery.ts`) and drawn by the product's own belt. Pair it with `route=village` and the frozen frame's query; absent, the frame carries no round, as an ordinary ride's does. More than the belt's 32 is REFUSED, because it would draw 32 under the name of more | `1` to `32`; default none |
 * | `race` | #1972: a lap race's worst case on every frame, for #1903's tablet reading (`realistic-budget.ts` §`LAP_RACE_SCENE_DRAW_CALLS`): the rider and seven bots, five of the eight hit, every pick-up point of a three-lap race of 40 m laps and ten puddles (`realistic/lap-race.ts`), drawn by the product's own belt. With `world=stylised`, in the scenery-free STYLISED frame, and REFUSED beside `route`; since #1971 in the realistic world too, on the route's own frame with its scenery (`route=village` is #1689's hold), held to §`LAP_RACE_VILLAGE_DRAW_CALLS`. REFUSED beside `delivery` and `town` in both | `worst`; default none |
 * | `look` | #3281: an ordinary ride's light and weather on every frame (`port.ts` §`SceneFrame.weather`, `ride-sky.ts` §`rideWeatherOf`), the rider's choice before the ride, for the owner's photographs of each look and the frame check in rain at dusk: drawn as a re-lighting, no call and no triangle, but for rain's falling streaks, one call (PR #3409). A frame carrying a round (`delivery`) draws the round's weather instead, as the product does | `overcast`, `rain`, `dusk`, `rain-dusk`; default none, clear daylight |
 * | `cityfar` | #1638: a CANDIDATE for a city centre's far-level cap (`realistic-budget.ts` §`MAPPED_BUILDING_MAX_CITY_FAR`, off in the product): a refill draws up to this many mapped buildings, every one past `MAPPED_BUILDING_MAX`'s 36 a `city-centre` building at its far level, for validation 0002 AE5's third row. A candidate to measure, never the cap: the cap is the number the tablet's rows support, which the owner rules on #1638. REFUSED unless `town=city`, the one town with a city-centre run | a whole number from 37 to 144 (`CITY_FAR_MOST`); default none, the product's cap |
 * | `smooth` | #4638: the frame's edge smoothing, in place of the rung's own (`quality.ts` §`QualitySettings.edgeSmoothing`, `none` on every rung of the ladder: the Android app's starting `fxaa` at 0.83 is `smooth=fxaa&scale=0.83` here, §`smoothedRung`), for the tablet's cost rows and the by-eye pictures: `fxaa`, one pass over the finished frame; `msaa`, two samples a pixel (`three-renderer.ts` §`EdgeSmoother`). One draw call and two triangles more than the world, either way | `none`, `fxaa`, `msaa`; default the rung's own |
 * | `scale` | #4638: a ceiling on the render scale of whichever rung is drawn (`quality.ts` §`capRenderScale`, the product's own #3358 ceiling), for the third candidate, drawing slightly below full resolution: `0.83` draws 69 % of the pixels. A ceiling and never a floor: a rung already at or under it is drawn as the ladder says. ⚠️ So the Android app's realistic rungs 1 to 4, which give up a share of what the ride started at (`quality.ts` §`deviceRung`), are `smooth=fxaa&scale=0.689` here, and the iOS app's, which starts at 0.67, are `scale=0.556`: `scale=0.67` there draws the top rung's pixels on every one of them. REFUSED outside (0, 1] | a number above 0 and at most 1; default none |
 *
 * ⚠️ **Unknown parameters and values are REFUSED**, as #457's page refused
 * them: a typo in a soak URL would otherwise measure the default under another
 * name, and a table of numbers cannot show that it did.
 */

import {
  ANCHOR_KINDS,
  HOLIDAY_DECORATIONS,
  type DecorationKind,
  type ItemTable,
} from '../../src/game/decorations';
import type { CountrysideLever } from '../../src/game/land-class';
import type { RealisticTrees } from '../../src/game/realistic-assets';
import {
  parseCalendarDay,
  NO_SEASON,
  seasonOn,
  type CalendarDay,
  type Hemisphere,
  type Season,
} from '../../src/game/season';
import type { NearTreeFade } from '../../src/game/near-tree-fade';
import type { EdgeSmoothing } from '../../src/game/quality';
import { MAPPED_BUILDING_MAX } from '../../src/game/realistic-budget';
import type { DepthPrepassMode, RealisticSurfaces } from '../../src/game/three-renderer';

import { PLACES, type Facing, type Place } from '../../src/demo/synthetic-road';

/**
 * The layers `?layers=` can switch off — #616. What each one holds, in both
 * worlds, is `layers.ts` §`LAYER_OWNERS`; turning one off hides it in whichever
 * world is drawn and replaces it with nothing, and never moves the rung.
 */
export const LAYERS = [
  'sky',
  'surfaces',
  'vegetation',
  'impostors',
  'structures',
  'water',
  'riders',
  // #620: the ground blobs under the scenery — one mesh for trees, shrubs,
  // rocks and structures alike, so a layer of its own rather than a share of
  // two. Off, it is #620's "before": the rock's baked occlusion is in the file
  // and has no switch.
  'grounding',
] as const;

/** One of {@link LAYERS}. */
export type Layer = (typeof LAYERS)[number];

/**
 * #619's levers that `?levers=` can switch off — each a before/after pair the
 * owner runs at one rung (validation 0002 Part AH), the product's setting
 * being the one with every lever on.
 *
 * - `foliage-order` — lever 1: the canopy drawn after the opaque world
 *   (`three-renderer.ts` §`FOLIAGE_RENDER_ORDER`). Off puts every vegetation
 *   mesh back where three draws it unasked. The picture is the same either way.
 * - `texture-bias` — lever 2: the realistic floor's one-mip-coarser
 *   photographs (`quality.ts` §`QualitySettings.textureLodBias`). Off samples
 *   them at the top rung's detail. It changes nothing on any rung above the
 *   floor, which carry no bias: pair it with `rung=5&ladder=0` — `rung=4`
 *   until #4933 gave the realistic ladder six rungs.
 * - `air` — #622: the fog leaning towards the sky in the direction looked, and
 *   the valley haze. Off flattens the direction table to its mean and turns the
 *   haze off, which is the picture before #622 — for the owner's BY-EYE
 *   comparison only. ⚠️ **Not a cost pair**: the shader runs either way, so
 *   #622's cost is two builds (validation 0002 Part AH §"The #622 rows").
 * - `roadside-models` — #1274: the lamp posts and the gantries' barriers as
 *   Poly Haven's `street_lamp_01` and `concrete_road_barrier`. Off loads the
 *   world without them, which draws the stylised world's shapes in the same
 *   calls — the picture before #1274 — for the owner's BY-EYE pair. Read at
 *   load, as `generated-conifers` is: off, neither file is fetched.
 * - `litter` — #1274, the owner's ruling of 2026-11-05: a village's litter,
 *   Poly Haven's `trashbag` beside its bins and `old_tyre` by a lamp post
 *   (`litter.ts`). Off loads the world without them, which is the street
 *   before it — for the owner's BY-EYE pair; pair it with `route=village`.
 *   Read at load: off, neither file is fetched.
 * - `chain-link` — #1274, the same ruling: the chain-link fence beside
 *   industrial, school and sports grounds (`chain-link.ts`). Off places none
 *   and loads neither of its files, which is the town before it — for the
 *   owner's BY-EYE pair; pair it with `town=grounds`, whose industrial estate
 *   is on the right from 950 m to 1 250 m and whose school is on the left
 *   from 1 300 m. On `route.ts`' road there is no mapped ground, and so no
 *   chain-link.
 * - `nearby-streets` — #2973: the mapped streets off the route — the
 *   parallel streets, each cross street run on past its junction's stub, the
 *   driveways and the parking aisles — drawn out to the fog in the side roads'
 *   mesh (`nearby-streets.ts`), and every mapped footprint kept off them
 *   (`footprint-buildings.ts` rule 3b). Off draws the route, its stubs and its
 *   overpasses' roads alone and drops no footprint for a street, which is the
 *   town before #2973 — for the owner's BY-EYE pair and the tablet's COST pair
 *   (no draw call more; the side roads' mesh carries more triangles). Pair it
 *   with `town=streets`, whose grid of streets runs from 900 m to 2 100 m. On
 *   `route.ts`' road there is no mapped street, and so none.
 * - `pacer` — #3283: the page's pacer, which rides ahead of the rider on
 *   every frame and with which `scene.ts` places no moving car (a pacer is
 *   a bot beside the rider). Off removes it and asks for the moving cars the
 *   free ride carries — the oncoming and crossing cars (`moving-cars.ts`),
 *   in ONE draw call of their own (`three-renderer.ts` §`ParkedCarBelt`) — so
 *   the browser draws them in real WebGL: the owner's BY-EYE capture and the
 *   tablet's COST pair. Pair it with a mapped town (`town=streets`): on
 *   `route.ts`' road there is no map, and so no moving car. A `race=` frame
 *   has its own bots, so none.
 * - `park-dressing` — #2685, the owner's hold of PR #2689 on 2026-11-16:
 *   a golf course's mown stripes, greens, flags and bunkers, and a
 *   cemetery's headstones, paths and wall (`park-dressing.ts`). Off draws
 *   both as their parks' planting alone, which is the PR as the owner held
 *   it — for the owner's BY-EYE pair; pair it with `town=parks`, whose golf
 *   course is on the right from 900 m and whose cemetery is on the left from
 *   1 000 m. On `route.ts`' road there is no mapped ground, and so none.
 * - `parked-cars` — #3278: the cars parked on the mapped houses' driveways,
 *   on the shops' aprons and at the kerbs of the mapped side streets
 *   (`parked-cars.ts`), in ONE draw call of their own (`three-renderer.ts`
 *   §`ParkedCarBelt`). Off places none, which is the street before #3278 —
 *   for the owner's BY-EYE pair and the tablet's COST pair (one draw call and
 *   the cars' triangles). Pair it with `town=streets`, whose houses, side
 *   streets and garages run from 900 m to 2 100 m, or `town=commercial` for a
 *   town's. On `route.ts`' road and `route=village` there is no mapped
 *   building or street, and so no car: the village's frozen frame is the
 *   same either way. A `delivery=` round has none either, whatever this says:
 *   its parked cars are its own obstacles.
 * - `ground-cover` — #4642: the grass, wild flowers, fallen leaves and
 *   small stones beside the road (`ground-cover.ts`), in ONE draw call of
 *   their own (`three-renderer.ts` §`GroundCoverBelt`), on the top two rungs only
 *   (`quality.ts` §`SCENERY_STOPS_AT`). Off plans none, which is the ground
 *   before #4642 to the pixel: the owner's BY-EYE before and the COST pair.
 * - `field-life` — #3286: the cows and sheep grazing on the mapped meadows
 *   and grassland, and the round bales on the mapped farmland in late summer
 *   and autumn (`field-life.ts`), in ONE draw call of their own
 *   (`three-renderer.ts` §`FieldLifeBelt`). Off places none, which is the
 *   fields before #3286 — for the owner's BY-EYE pair and the tablet's COST
 *   pair. Pair it with a `town=` whose corridor maps a meadow or farmland,
 *   and a `date=` in September or October for the bales. On `route.ts`' road
 *   and `route=village` there is no mapped field, and so none.
 * - `footways` — #2972: the mapped footways, sidewalks, cycleways, park
 *   paths and steps drawn as surfaces, and the mapped crossings as zebras
 *   (`footway-surfaces.ts`). Off draws none, which is the world before it —
 *   for the owner's BY-EYE pair and the tablet's COST pair (one draw call and
 *   its triangles); pair it with `town=footways`, whose suburb's sidewalks,
 *   cycleway and zebra are from 950 m to 1 550 m and whose park's path and
 *   steps are on the left from 1 650 m. On `route.ts`' road there is no
 *   corridor, and so none.
 * - `crag` — #1274: the rock face a steep bank wears, ambientCG's. Off draws
 *   the bank in the scree's photograph, which is the picture before #1274 —
 *   for the owner's BY-EYE comparison. ⚠️ **Not a cost pair either**: the
 *   ground's shader is the same program with it off, and samples one
 *   photograph on a bank where it sampled the other.
 * - `generated-conifers` — #1294: the firs generated to their budget (ADR
 *   0049 D-1), in Poly Haven's photographed sprigs. Off loads the fir
 *   photoscans they replaced instead and leaves the broadleaves generated,
 *   which is the world #1283 left — the fir's own BY-EYE pair and the tablet's
 *   cost pair for it: the two sets are different files, so the frame time,
 *   the draw calls and the triangles of one run against the other are the
 *   firs' own difference. ⚠️ **Read at load**: it chooses which files are
 *   fetched, so it is a different URL and not a switch on a running page.
 *   ⚠️ **There was a `generated-trees` lever beside it until #1293** — #1283's,
 *   which loaded every tree's photoscan. The scanned broadleaves were deleted
 *   on the owner's ruling of 2026-11-26, so the lever has nothing to load and
 *   `?levers=-generated-trees` is refused like any other name not listed here.
 * - `ground-blend` — #1523: the realistic ground as it was before #627's
 *   verge, rock and scree and #1274's crag — #425's near and far photograph
 *   and #460's patchwork, in a program that holds none of the blend's code or
 *   its six maps (`three-renderer.ts` §`realisticSurfacesOf`). The tablet's
 *   COST pair for the blend, which `crag` is not; it changes the picture too.
 * - `road-wear` — #1523: the realistic road without #628's wear and #879's
 *   roughness and relief — no wheel track, no dust, no patch loop in its
 *   program. The tablet's cost pair for the wear, which `game-harness.ts`'s
 *   wear switch is not: that one zeroes uniforms and keeps the loop.
 * - `surface-bounds` — #1523's fix to both: the wear's patch loop only on a
 *   triangle a patch can reach and the paint's noise only on paint, and the
 *   ground blend's derivatives taken once. Off builds both shaders as they
 *   were before it, which draws the same picture (the browser gate holds the
 *   two to one) — the tablet's before/after pair for the fix on one build.
 *
 * None of #1523's changes anything a rider can reach: the product always
 * builds both surfaces, bounded, and only this page's URL turns one off.
 *
 * - `fir-prepass` — #1523's fix to the generated firs (#1294): each fir mesh
 *   drawn after a depth pre-pass that only cuts, so the lit shader runs on
 *   the one fragment a pixel keeps (`three-renderer.ts` §`withDepthPrepass`).
 *   Off draws the firs as they were before it, which is the same picture (the
 *   browser gate holds the two to one) — the tablet's before/after pair for
 *   the fix on one build. The product always draws the pre-pass.
 *
 * - `near-tree-fade` — #545, the owner's ruling of 2026-11-02: a realistic
 *   tree whose trunk comes within 6 m of the camera's eye fades out, gone by
 *   4.5 m (`near-tree-fade.ts`). Off draws every tree whole however near, as
 *   before the ruling — the owner's BY-EYE before/after pair for the fade.
 *   Pair it with `at` where a tree stands beside the road. The product always
 *   fades.
 *
 * - `people` — #1541: the people on the pavements, front paths and footways
 *   (`people.ts`, `three-renderer.ts` §`PeopleBelt`). Off places nobody, so the
 *   frame draws neither their bodies' call nor their impostors' — the tablet's
 *   COST pair for them (validation 0002 Part AJ), and the owner's by-eye pair.
 *   The product draws them on the top realistic rung (`quality.ts`
 *   §`QualitySettings.people`).
 *
 * - `settlement-clearing` — #1534: the trees, shrubs and rocks left standing on
 *   a village's or a farmstead's ground, as every frame was before #1534
 *   (`scene.ts` §`SceneInput.settlementsWooded`). The tablet's cost pair for
 *   the clearing, which can only take instances away, and the owner's BY-EYE
 *   pair for it. Changes nothing a rider can reach.
 *
 * - `nature` — #4860: the route's own season as in midsummer on any `date`,
 *   the holiday left as it is. Since the broadleaves stand bare in winter a
 *   December frame has fewer triangles than an October one; off, a holiday's
 *   own triangles can be read off a frame with every leaf up.
 *
 * - `decorations` — #1622: no holiday on any `date`, as a rider who switched
 *   Settings' "Holiday decorations" off rides. The route's seasonal nature is
 *   unaffected (`season.ts` §`seasonOn`).
 *
 * - `land-planting`, `land-boundaries`, `ground-clutter` — #1542's three
 *   changes, each off on its own (`scene.ts` §`SceneInput.countrysideOff`):
 *   the species mix and clustering by land class, field boundaries along
 *   farmland's edges, and stones on pasture and a wood's floor. Off is the
 *   countryside before #1542. They change only covered land, so pair them with
 *   `town=countryside`: on `route.ts`' road, which has no corridor, every one
 *   is the same picture. The owner's BY-EYE pair, and the tablet's cost pair
 *   (validation 0002 Part AH, #1542's rows).
 *
 * - `hedge-breaks`, `small-stones` — the owner's ruling of 2026-10-24 on
 *   #1542, each off on its own: mapped farmland's roadside hedge lowered and
 *   broken by gaps, a gate, fence and open verge (`settlements.ts`
 *   §`roadsidePiece`), and rocks on mapped farmland and a wood smaller and
 *   kept back from the road (`scatter.ts` §`STONE_SCALE`). Off, each is the
 *   countryside as #1542 first drew it. `hedge-breaks` has nothing to change
 *   with `land-boundaries` off; `small-stones` has nothing to change only
 *   with BOTH `land-planting` and `ground-clutter` off — with `ground-clutter`
 *   alone off it still shrinks a wood's rocks and keeps them back from the
 *   road.
 *
 * - `window-reveals` — #1659: every mapped window kind's view-dependent
 *   reveal, its sun's shadows on the glass and its sill's on the wall
 *   (`three-renderer.ts` §`windowRevealsOf`). Off builds the facade program
 *   without the term — its two functions built empty, not a uniform at zero,
 *   as `road-wear` does — so every window is drawn flat, as a decal: the
 *   tablet's COST pair and the owner's BY-EYE pair. Pair it with `town=mixed`
 *   or `town=richmond`: on `route.ts`' road there is no mapped building. The
 *   product always builds the reveals.
 *
 * - `mapped-blobs` — #1657: the ground blob under every drawn mapped building
 *   (`three-renderer.ts` §`MappedBuildingBelt.grounded`). Off hands no mapped
 *   building to the blob belt, which is the picture and the cost before
 *   #1657: the tablet's COST pair (two triangles a building, and the blended
 *   ground under it) and the owner's BY-EYE pair. Only a town has mapped
 *   buildings, so pair it with `town=mixed`; on `route.ts`' road the two are
 *   the same picture. The product always grounds them.
 *
 * - `overhang-shadows` — #1658: the sun's own shadow under a mapped wall's
 *   eaves, on the walls the sun lights, as deep as its slant makes it
 *   (`three-renderer.ts` §`overhangShadowsOf`). Off builds the facade program
 *   without the term — its function and its splice left out, not a uniform at
 *   zero, as `road-wear` does — so every wall under eaves has #1588's
 *   symmetric band, sunny side and shaded side alike: the tablet's COST pair
 *   and the owner's BY-EYE pair. Pair it with `town=mixed`: on `route.ts`'
 *   road there is no mapped building. The product always builds the shadows.
 *
 * - `urban-class` — #1634: the town's urban class (`urban-class.ts`), built
 *   from its corridor and mask as `GameView`'s press builds it. Off plans the
 *   footprints with `NO_URBAN_CLASS`, every stretch `unknown`, which is the
 *   class forced to `unknown` that #1638's before row names: today, an
 *   untagged footprint at the flat 2 storeys rather than chosen by class,
 *   use, area and its tagged neighbours. The owner's BY-EYE pair, and the
 *   tablet's cost pair (taller boxes add fill, not draw calls). Only a `town`
 *   has a class; on `route.ts`' road the two are the same picture. The
 *   product always builds the class. Since #1637 off also takes a city
 *   centre's street and terraced blocks with it — `town=city-street`'s before.
 *   Since #2024 off also takes every inferred barn and pole building with it:
 *   their rule needs a `rural` stretch, and `NO_URBAN_CLASS` reads `unknown`.
 *
 * - `split-roofs` — #1660: L-, T-, U- and Z-shaped mapped houses pitched over
 *   their 2–3 rectangles (`rectilinear-roofs.ts`), and no roof over a notch.
 *   Off plans every footprint by `main`'s rule, every one below 0.85
 *   rectangularity flat behind its parapet. Read at load, as
 *   `generated-conifers` is, since plans are built at ride start. The owner's
 *   BY-EYE pair and the tablet's cost pair; pair it with `town=mixed`, whose
 *   every fifth house is an L. The product always splits.
 *
 * - `house-archetypes` — #1782: each mapped residential footprint's US house
 *   archetype (`house-archetypes.ts`) — ranch, Cape, Colonial, Foursquare,
 *   bungalow, farmhouse — setting its roof, pitch, porch, shutters, picture
 *   window, dormers, garage and cladding together. Off plans every footprint
 *   by `main`'s independent seeded shares, byte for byte. Read at load, as
 *   `split-roofs` is, since plans are built at ride start. The owner's BY-EYE
 *   pair and the tablet's cost pair (plan-time only: no call, no byte, no
 *   shader term); pair it with `town=houses`, which has every archetype, or
 *   `town=mixed`, which has four. The product always chooses them.
 *
 * - `roof-variants` — #1785: the archetypes' roof variants (`footprint-buildings.ts`
 *   §`variantRoof`) — a gambrel on some farmhouses, a saltbox on some
 *   Colonials, a half-hipped gable on some bungalows and a side-hipped roof on
 *   some ranches. Off, no variant is chosen and every plan is as before, byte
 *   for byte. Read at load, as `house-archetypes` is. The owner's BY-EYE pair
 *   and the tablet's cost pair (plan-time only: no call, no byte, no shader
 *   term); pair it with `town=houses`, which has all four. The product always
 *   chooses them.
 *
 * - `dormer-variants` — #1786: the archetypes' dormers (`footprint-buildings.ts`
 *   §`dormerOf`) — two gabled dormers on a Cape, a hipped one on a
 *   Foursquare's route-facing slope and a wide shed one on a bungalow. Off,
 *   every dormer is #1588's and every plan is as before, byte for byte. Read
 *   at load, as `roof-variants` is. The owner's BY-EYE pair and the tablet's
 *   cost pair (plan-time only: no call, no byte, no shader term); pair it with
 *   `town=houses`. The product always builds them.
 *
 * - `archetype-porches` — #1784: the archetypes' full-width front porches on
 *   posts (a Foursquare's, a bungalow's, a farmhouse's) and their own eaves
 *   (`footprint-buildings.ts` §`FootprintPlanOptions`), 0.65 m on a bungalow
 *   and a Foursquare and 0.15 m on a Cape. Off, every porch is #1589's seeded
 *   width and every eave #1581's 0.4 m, every plan as before, byte for byte.
 *   Read at load, as `dormer-variants` is. The owner's BY-EYE pair and the
 *   tablet's cost pair; pair it with `town=houses`. The eave's shadow on the
 *   wall stays at 0.4 m's either way (`docs/agents/game.md`). The product
 *   always builds them.
 *
 * - `commercial-archetypes` — #1783: each mapped commercial or multi-family
 *   footprint's archetype (`building-archetypes.ts`) — a brick main-street
 *   block, a strip front, a garden apartment — setting its cladding, roof,
 *   ground floor and upper windows together. Off, every plan is as before,
 *   byte for byte. Read at load, as `house-archetypes` is. The owner's BY-EYE
 *   pair and the tablet's cost pair (plan-time only: no call, no byte, no
 *   shader term); pair it with `town=commercial`, which has all three, or
 *   `town=mixed`, whose high street is main-street blocks. The product always
 *   chooses them. ⚠️ The pair's planting differs in one place, by design
 *   (#1922): a garden apartment has no garage, so where the control's seeded
 *   garage has a driveway, whose ground is cleared, the product plants trees
 *   (`building-archetypes.ts` §`GARDEN_APARTMENT_FEATURES`).
 *
 * - `facade-kit` — #3334: a mapped shop, retail strip, office or terraced
 *   house beside a `town` or `city-centre` stretch wrapped, at the near
 *   level, in the downtown kit's facade pieces (`facade-kit.ts`): shop fronts
 *   on the ground floor, windows above, a cornice, each building its own. Off, no plan has a
 *   wrap and every one is drawn as its extrusion, as before; each plan's
 *   extrusion is the same bytes either way. Read at load, as
 *   `commercial-archetypes` is. The owner's BY-EYE pair and the tablet's cost
 *   pair (one draw call for every wrap in view, inside the mapped buildings'
 *   six; a wrap is at most 3 000 triangles and the nearest six are wraps, a side of the street in turn); pair it with
 *   `town=terrace`, whose houses stand to 1 200 m and its shops and offices
 *   beyond, or with `town=city-street`, whose street front is a city centre's
 *   own lots (#1637), wrapped as a mapped shop is. ⚠️ Not `town=city`: its
 *   street front is procedural house lots, which are no footprint plan and
 *   which no wrap reaches; it draws the same frame either way. The product
 *   always wraps them.
 * - `shop-aprons` — #2848: the paved apron before each mapped commercial
 *   footprint's front, from its wall to the kerb, where no footway is mapped
 *   before it (`shop-aprons.ts`). Off, no plan has one and every plan is as
 *   before, byte for byte: the shops stand on grass to the road's edge. Read
 *   at load, as `commercial-archetypes` is. The owner's BY-EYE pair and the
 *   tablet's cost pair (plan-time only: no call, no byte, no shader term; 32
 *   triangles a block of `town=commercial`, inside the mapped buildings'
 *   own); pair it with `town=commercial`, whose main street has one before
 *   every block. The product always lays them.
 *
 * - `building-type` — #1791: each mapped footprint's `building_type` and
 *   `landmark` (`building-types.ts`) deciding what it is drawn as, over the
 *   land-use guess — a garage, a shed and a barn as no house, a shop on
 *   residential land as a shop, a church or a school as a plain civic block.
 *   Off, every footprint is planned untyped, as before, byte for byte. Read at
 *   load, as `house-archetypes` is. The owner's BY-EYE pair and the tablet's
 *   cost pair (plan-time only: no call, no byte, no shader term); pair it with
 *   `town=typed`, which has a footprint of every row. The product always
 *   reads the type.
 * - `steeples` — #2021: a mapped place of worship (the `worship` landmark, or
 *   a church, a chapel or a cathedral) given a square tower and a pyramidal
 *   spire at the end of its long axis away from its front door
 *   (`footprint-buildings.ts` §`STEEPLE`), 12 triangles in its walls and roof;
 *   since #2100 24 near and 12 far, with a belfry's band painted in `trim`,
 *   and its roof and spire slate.
 *   Off, every one is #1791's plain civic block, as before, byte for byte.
 *   Read at load, as `building-type` is, and only while it is on. The owner's
 *   BY-EYE pair and the tablet's cost pair (plan-time only: no call, no byte,
 *   no shader term); pair it with `town=typed`, whose church has one. The
 *   product always builds them.
 * - `landmark-churches` — #1794: a mapped place of worship whose footprint
 *   holds a nave and a tower drawn as a church (`mapped-landmarks.ts`): a nave
 *   under a 45° gable, over #1660's rectangles on an L or a cross, with
 *   #2021's tower and spire, the spire's top at the mapped height where that
 *   is a spire's, else at 1.8 times the ridge, at most 40 m. Off, every one is
 *   planned as before — #1791's civic block with #2021's steeple — byte for
 *   byte. Read at load, as `steeples` is, and only while it and
 *   `building-type` are on. The owner's BY-EYE pair and the tablet's cost pair
 *   (plan-time only: no call, no byte, no shader term); pair it with
 *   `town=churches`. The product always builds them.
 * - `landmark-civic` — #1795: a mapped town hall or school (`townhall` or
 *   `school` landmark; `townhall`, `civic`, `government` or `school` type)
 *   whose footprint holds the block (≥ 100 m², rectangularity ≥ 0.6) drawn
 *   as one (`mapped-landmarks.ts`): brick, its front an odd number of bays
 *   with the door in the middle one; a town hall's entry under a posted
 *   canopy and a cupola on its ridge or roof; a school without. Off, every
 *   one is #1791's civic block, as before, byte for byte. Read at load, as
 *   `landmark-churches` is, and only while `building-type` is on. The owner's
 *   BY-EYE pair and the tablet's cost pair (plan-time only: no call, no byte,
 *   no shader term); pair it with `town=civic`. The product always builds
 *   them.
 * - `house-styles` — #3251: a mapped footprint's house model chosen by its
 *   setting (`house-models.ts` §`houseStyleOf`): a modern model beside a
 *   `village`, `town` or `city-centre` stretch, a traditional one on farmland
 *   and beside a `rural` or unclassed stretch, and a seeded half of a
 *   village stretch's traditional (the owner's ruling on #3273: a village is
 *   a mix). The style chooses among RESIDENTIAL models only: the brick shop
 *   fits a commercial footprint in any setting. Every committed model is
 *   traditional, so on, a house beside a town is drawn as its extrusion where
 *   before it was drawn as one of #1585's models. And a modern footprint's extrusion
 *   is a CONTEMPORARY house (`house-archetypes.ts` §`contemporaryArchetypeOf`:
 *   a flat or low 25° roof, plain windows with no sash bars or shutters, a
 *   picture window, a garage on most, render or boards, no porch, dormer or
 *   chimney) where it was one of #1782's or a seeded one, and a residential
 *   block of three or four storeys in a town is the modern flats
 *   (`building-archetypes.ts` §`modernFlatsFit`). Off, a footprint takes any
 *   model that fits it and every plan is as before, byte for byte. Read at
 *   load, as `house-archetypes` is, and only while `urban-class` is on: with
 *   no class every footprint is traditional. The owner's BY-EYE pair and the
 *   tablet's cost pair (plan-time only: no call, no byte, no surface and no
 *   shader term; fewer triangles on, never more); pair it with `town=houses`,
 *   a village's street of houses, `town=mixed`, a town's, and `town=richmond`,
 *   whose narrow lots fit #1585's models. The product always chooses by
 *   setting.
 * - `inferred-outbuildings` — #2023: an untagged footprint inferred a garage
 *   (20 to 75 m², roughly square, a house within 40 m and set back behind it
 *   from the street) or a shed (12 to 20 m²), spike 0033's thresholds, and
 *   drawn as #1791's (`footprint-buildings.ts` §`footprintKindOf`). Off, every
 *   untagged footprint is planned as before, byte for byte; a mapped type is
 *   never inferred over either way. Read at load, as `building-type` is, and
 *   only while it is on. The owner's BY-EYE pair and the tablet's cost pair
 *   (plan-time only: no call, no byte, no shader term); pair it with
 *   `town=untagged`, or a ride's corridor. The product always infers them.
 * - `inferred-commercial` — #2026: an untagged footprint of 1 000 m² or more
 *   on a `village` or `town` stretch, within 50 m of a primary, secondary or
 *   tertiary street, inferred commercial and drawn as a mapped shop
 *   (`footprint-buildings.ts` §`footprintKindOf`). Off, every such footprint
 *   is planned as before, byte for byte; a mapped type is never inferred over
 *   either way. Read at load, as `inferred-outbuildings` is, and only while
 *   `building-type` is on. The owner's BY-EYE pair and the tablet's cost pair
 *   (plan-time only: no call, no byte, no shader term); pair it with
 *   `town=untagged` held at 400 m to 700 m, or a ride's corridor. The product
 *   always infers them.
 * - `map-pois` — #2975: a footprint the map's POIs make a shop, a café or a
 *   fuel station planned as one: a shop front, on a café always with its
 *   awning, and an untyped fuel station's footprint as its open canopy
 *   (`footprint-buildings.ts` §`FUEL_CANOPY`). Off, every footprint is
 *   planned as it is with no POI, byte for byte. Read at load. The owner's
 *   BY-EYE pair and the tablet's cost pair (plan-time only: no call, no
 *   byte, no shader term); pair it with `town=pois`, or a ride's corridor.
 *   The product always reads them.
 * - `inferred-barns` — #2024: an untagged footprint on a `rural` stretch
 *   inferred a barn (100 m² or more, rectangular, at least 40 m back from the
 *   street, a house within 80 m standing nearer it) — a gambrel or a steep
 *   gable on planks, by a seeded share — or over 250 m² a metal pole building
 *   (`footprint-buildings.ts` §`footprintKindOf`). Off, every such footprint
 *   is planned as before, byte for byte; a mapped type is never inferred over
 *   either way. Read at load, as `inferred-outbuildings` is, and only while
 *   `building-type` is on. The owner's BY-EYE pair and the tablet's cost pair
 *   (plan-time only: no call, no byte, no shader term); pair it with
 *   `town=untagged` past 2 150 m, or a ride's corridor. The product always
 *   infers them. Needs `urban-class` on: a barn stands on a `rural` stretch, so
 *   with `-urban-class` (every stretch `unknown`) none is inferred either.
 * - `mapped-roof-shape` — #1790: each mapped footprint's `roof:shape`,
 *   `roof:orientation`, `roof:direction`, `building:levels` and `roof:levels`,
 *   where #1789 carries them (`footprint-buildings.ts` §`MAPPED_ROOFS`,
 *   §`storeyMetresOf`), setting its roof, its ridge's run and its storeys of
 *   windows. Off, every tag is ignored and the archetype's roof or today's
 *   rule applies, every plan as before, byte for byte. Read at load, as
 *   `roof-variants` is. The owner's BY-EYE pair and the tablet's cost pair
 *   (plan-time only: no call, no byte, no shader term); pair it with
 *   `town=roofs`, whose every house is tagged. The product always reads them.
 * - `mapped-paint` — #1792: each mapped footprint's `building:colour`,
 *   `roof:colour`, `building:material` and `roof:material`, where #1789
 *   carries them, painting and cladding it on the belt's own surfaces and
 *   paints (`footprint-buildings.ts` §`MAPPED_WALL_SURFACES`,
 *   §`MAPPED_ROOF_SURFACES`, `building-paint.ts` §`mappedPaintEntry`): brick
 *   is brick, wood clapboard, a metal roof corrugated, and a colour the
 *   nearest paint its surface already has. Off, the four tags are ignored,
 *   every plan as before, byte for byte. Read at load, as `mapped-roof-shape`
 *   is. The owner's BY-EYE pair and the tablet's cost pair (plan-time only: no
 *   call, no byte, no shader term); pair it with `town=painted`, whose every
 *   house is tagged. The product always reads them.
 * - `start-year` — #1793: each mapped house's start year, where #1789 carries
 *   it, narrowing its archetype to those of its era (`house-archetypes.ts`
 *   §`ARCHETYPE_ERAS`) — a rural near-square two-storey house of 1915 a
 *   Foursquare, where untagged it is a farmhouse — and ignored where it would
 *   leave none. Off, every year is ignored, every plan as before, byte for
 *   byte. Read at load, as `house-archetypes` is, and only while that is on.
 *   The owner's BY-EYE pair and the tablet's cost pair (plan-time only: no
 *   call, no byte, no shader term); pair it with `town=dated`, whose every
 *   house but its controls is dated. The product always reads them.
 *
 * - `facade-trims` — #1663: the mapped facades' trims — a lintel over each
 *   window's head (stone on brick, the trim's paint on render and clapboard,
 *   deeper over the ground floor), quoins up a brick wall's corners in
 *   alternating long and short blocks (none on a terraced building), and a
 *   stone string course on each of its storey lines, the ground floor's band
 *   deeper (`three-renderer.ts` §`trimsGlsl`). Off builds the facade program
 *   without the term — its splice, constants and varying left out, not a
 *   uniform at zero, as `road-wear` does — so every mapped wall is as it was
 *   before #1663: the tablet's COST pair and the owner's BY-EYE pair. Pair it
 *   with `town=mixed`: on `route.ts`' road there is no mapped building. The
 *   product always builds the trims.
 *
 * - `weathering` — #1661: the mapped facades' weathering — the photograph
 *   laid per building and its repeat broken, splash grime at a wall's foot,
 *   streaks under the sills, a flat roof's drip, a roof's eaves courses and
 *   moss, a parged plinth (`three-renderer.ts` §`weatheringOf`). Off builds
 *   both facade programs without the term — its functions and splices left
 *   out, not a uniform at zero, as `road-wear` does — so every mapped wall is
 *   as freshly rendered as before #1661: the tablet's COST pair and the
 *   owner's BY-EYE pair. Pair it with `town=mixed`: on `route.ts`' road there
 *   is no mapped building. The product always builds the weathering.
 *
 * - `window-rooms` — #1662: the rooms behind every mapped pane — each pane's
 *   ray followed into a procedural room, painted from a seeded palette — and
 *   the glass's reflection weighted by Schlick's Fresnel rather than a
 *   constant metalness (`three-renderer.ts` §`windowRoomsOf`). Off builds the
 *   facade program without the term — the function, its calls and the
 *   finish's change left out, not a uniform at zero, as `road-wear` does — so
 *   every pane is #1581's dark room and gradient at metalness 0.35: the
 *   tablet's COST pair and the owner's BY-EYE pair. Pair it with `town=mixed`:
 *   on `route.ts`' road there is no mapped building. The product always
 *   builds the rooms.
 *
 * - `lot-realism` — #1665: #1661's weathering on the procedural lots' walls
 *   and roofs — the photograph's repeat broken, splash grime at a wall's
 *   foot, moss on a roof — and #1662's rooms behind their glass
 *   (`three-renderer.ts` §`lotRealismOf`). Off builds the lots' wall, roof and
 *   glass programs without the terms — their functions and splices left out,
 *   not a uniform at zero, as `road-wear` does — so every lot is drawn as
 *   before #1665: the tablet's COST pair and the owner's BY-EYE pair. Pair it
 *   with `route=village` and `-village-models`: on `route=village` the houses
 *   are #1585's models, which this lever does not touch, so the pair is
 *   identical there until the models are off (the models' weathering is a
 *   follow-up under #1656). The product always builds it.
 *
 * - `village-models` — #1566: the procedural villages' houses and
 *   main-street blocks drawn as #1585's models (`three-renderer.ts`
 *   §`VillageHouseBelt`). Off draws every plot as its procedural building,
 *   as before the models — its plot layout and its paint stay: the owner's
 *   BY-EYE pair and the tablet's cost pair (one draw call, and the models'
 *   triangles inside the structure term). Pair it with `route=village`: the
 *   default road's villages are far from its holds. The product always
 *   draws the models.
 *
 * - `facade-wreath` — #1626: the wreath the facade draws on every mapped
 *   front door while the winter lights are on (`three-renderer.ts`
 *   §`facadeWreathOf`). Off writes the wreath's uniform 0 whatever the
 *   holiday: the proof that the wreath costs no call (the frame's calls are
 *   the same either way) and the owner's BY-EYE pair. Pair it with a `date`
 *   in the winter lights and `town=mixed`: only a town has mapped buildings.
 *   The product always draws the wreath.
 *
 * - `dressing` — #2389: the course dressing — arches over the road, banners
 *   and flags on its verges (`course-dressing.ts`) — left off the frame
 *   (`scene.ts` §`SceneInput.dressingOff`). It is drawn in the decoration
 *   belt's one call, so off is the proof that it costs no call on a frame
 *   whose holiday is drawn, and the owner's BY-EYE pair. The product always
 *   places it, on a rung that draws the holiday's decorations.
 *
 * - `walked-ground` — #4631: the rule that keeps every tree, shrub and rock
 *   off the mapped footways, the pavements, the door paths and the road
 *   (`walked-ground.ts`). Off stands each one where its placer put it
 *   (`scene.ts` §`SceneInput.walkedGroundOff`), on a sidewalk if that is
 *   where: the owner's BY-EYE before. Pair it with `town=footways`, whose
 *   suburb's verge trees stood on its sidewalks and its cycleway. Any rung,
 *   either world. The product always applies the rule.
 *
 * - `clear-light` — #4639: the realistic world's look, the light of a clear
 *   day and the grade inside AgX (`realistic-look.ts`). Off is ADR 0026 D-9's
 *   solved light under three's own AgX
 *   (`three-renderer.ts` §`realisticLookOf`), the world before it: the owner's
 *   BY-EYE before and the tablet's COST pair. Any road, any realistic rung.
 *   The product always draws the look.
 *
 * - `tarmac-hue` — #4639: the road's tint drawn in the asphalt photograph's
 *   own hue. Off builds the road without it
 *   (`three-renderer.ts` §`RealisticSurfaces.tarmacHue`), in the tint's slate
 *   blue: the owner's BY-EYE before. Any road. The product always draws it.
 *
 * - `surface-variation` — #4639: the tarmac's tone, the grass's tone and the
 *   verge worn to dry earth. Off builds the road and the ground without them
 *   (`RealisticSurfaces.variation`), the code out of both programs: the
 *   owner's BY-EYE before and the tablet's COST pair. The product draws them
 *   on every realistic rung that has the surface detail.
 *
 * - `shade` — #4682: the soft shade worked out on the device, in a window
 *   that follows the rider (`shade-window.ts`, ADR 0117 D-5). Off builds the
 *   road and the ground without its code and bakes nothing
 *   (`RealisticSurfaces.shade`): the owner's BY-EYE before and the tablet's
 *   COST pair. The product draws it on every realistic rung that has the
 *   surface detail.
 *
 * - `sky-last` — #4750: the photographed sky drawn after the opaque world
 *   and the foliage, and only where nothing else was drawn
 *   (`three-renderer.ts` §`SkyBackdrop`), with the hills on the horizon after
 *   it. Off draws it as three's own scene background, first and over the
 *   whole picture, as every frame was before #4750. The picture is the same
 *   either way (the browser gate holds the two to one): the tablet's
 *   before/after COST pair, which nobody has read yet. Any road. The product
 *   always draws it last.
 */
export const LEVERS = [
  'air',
  'archetype-porches',
  'building-type',
  'chain-link',
  'clear-light',
  'commercial-archetypes',
  'crag',
  'decorations',
  'dormer-variants',
  'dressing',
  'facade-kit',
  'facade-trims',
  'facade-wreath',
  'fir-prepass',
  'foliage-order',
  'footways',
  'generated-conifers',
  'ground-blend',
  'ground-clutter',
  'hedge-breaks',
  'house-archetypes',
  'house-styles',
  'inferred-barns',
  'inferred-commercial',
  'inferred-outbuildings',
  'land-boundaries',
  'landmark-churches',
  'landmark-civic',
  'land-planting',
  'litter',
  'map-pois',
  'lot-realism',
  'mapped-blobs',
  'mapped-paint',
  'mapped-roof-shape',
  'nature',
  'near-tree-fade',
  'nearby-streets',
  'overhang-shadows',
  'pacer',
  'park-dressing',
  'parked-cars',
  'field-life',
  'ground-cover',
  'people',
  'road-wear',
  'roadside-models',
  'roof-variants',
  'settlement-clearing',
  'shade',
  'shop-aprons',
  'sky-last',
  'small-stones',
  'split-roofs',
  'start-year',
  'steeples',
  'surface-bounds',
  'surface-variation',
  'tarmac-hue',
  'texture-bias',
  'urban-class',
  'village-models',
  'walked-ground',
  'weathering',
  'window-reveals',
  'window-rooms',
] as const;

/** One of {@link LEVERS}. */
export type Lever = (typeof LEVERS)[number];

/** One configuration of the page. */
export interface RealisticPageConfig {
  readonly world: 'realistic' | 'stylised';
  readonly rung: 0 | 1 | 2 | 3 | 4 | 5;
  readonly ladder: boolean;
  readonly seconds: number;
  readonly soakMinutes: number;
  readonly at: number | undefined;
  /** #4388: the ride's clock on a held frame, seconds; `undefined` is nought. Only with {@link at}. */
  readonly clock: number | undefined;
  readonly panel: boolean;
  /** The layers switched off, in {@link LAYERS}' order, each at most once — #616. */
  readonly layersOff: readonly Layer[];
  /** #619's levers switched off, in {@link LEVERS}' order, each at most once. */
  readonly leversOff: readonly Lever[];
  /**
   * Which way the route is turned — #702. `undefined` is the route unturned,
   * the one every Part Z and Part AH row was taken on.
   */
  readonly facing: Facing | undefined;
  /**
   * A mapped town to ride through — #1581's by-eye pair for the owner, near a
   * town and inside one. `undefined` is `route.ts`' road, with no corridor.
   */
  readonly town:
    | 'mixed'
    | 'richmond'
    | 'countryside'
    | 'terrace'
    | 'city'
    | 'city-street'
    | 'houses'
    | 'commercial'
    | 'roofs'
    | 'typed'
    | 'untagged'
    | 'painted'
    | 'dated'
    | 'churches'
    | 'civic'
    | 'grounds'
    | 'level'
    | 'parks'
    | 'streets'
    | 'rail'
    | 'fields'
    | 'scenery'
    | 'pasture'
    | 'tracks'
    | 'yards'
    | 'footways'
    | 'water'
    | 'pois'
    | 'settings'
    | 'skyline'
    | undefined;
  /**
   * #1559: `route.ts` §`villageRoute` instead of its default road, for
   * validation 0002 AE2; since #1996 `out-and-back`, for the turning point's
   * frames; since #3279 `signs`, for the road signs' frames; since #4703
   * `reversal`, for a turnaround at one point. `undefined` is the default
   * road, unchanged.
   */
  readonly route: 'village' | 'out-and-back' | 'signs' | 'reversal' | undefined;
  /**
   * #4703: the degrees `route=reversal` turns through, to the left where they
   * are below nought. `undefined` is the fixture's own 172° to the right.
   */
  readonly turn: number | undefined;
  /**
   * #1622: the rider's local day the ride starts on. `undefined` is this
   * device's own day, as a ride reads it (`season.ts` §`deviceToday`).
   */
  readonly date: CalendarDay | undefined;
  /**
   * #1624: what the holidays decorate with — `probe` for {@link PROBE_DECORATIONS},
   * `undefined` for the product's own table.
   */
  readonly decorations: 'probe' | undefined;
  /**
   * #1623: where every road is ridden, for the route's season. `undefined` is
   * 51.5° N, every road where it was. @see route.ts §PLACES
   */
  readonly place: Place | undefined;
  /**
   * #1815: how many of each Delivery piece every frame carries, ahead of the
   * rider. `undefined` is a frame with no round, as an ordinary ride's.
   * @see realistic/delivery.ts
   */
  readonly delivery: number | undefined;
  /**
   * #1972: a lap race's worst case on every frame — in the stylised world's
   * scenery-free frame, or since #1971 on the realistic world's own frame.
   * `undefined` is a frame with no race, as an ordinary ride's.
   * @see realistic/lap-race.ts
   */
  readonly race: 'worst' | undefined;
  /**
   * #2366: a Delivery level's weather on every frame that carries a round —
   * `rain` (the rain's one call), `dusk` (the dimmer light, no call), or
   * `rain-dusk`, both. `undefined` is clear daylight. @see realistic/delivery.ts
   */
  readonly weather: 'rain' | 'dusk' | 'rain-dusk' | undefined;
  /**
   * #3281: an ordinary ride's light and weather on every frame — the look the
   * rider chose before the ride. `undefined` is clear daylight, the frame
   * carrying no weather at all.
   */
  readonly look: 'overcast' | 'rain' | 'dusk' | 'rain-dusk' | undefined;
  /**
   * #1638: a candidate city centre's far-level cap, handed to
   * `mapped-buildings.ts` §`mappedBuildingsOf` with the town's plans.
   * `undefined` is the product's own (`realistic-budget.ts`
   * §`MAPPED_BUILDING_MAX_CITY_FAR`), which is off.
   */
  readonly cityFar: number | undefined;
  /** #4638: the edge smoothing drawn in place of the rung's own. `undefined` is the rung's. */
  readonly smooth: EdgeSmoothing | undefined;
  /** #4638: a ceiling on the drawn rung's render scale, in (0, 1]. `undefined` is none. */
  readonly scale: number | undefined;
}

/** The ride the owner is asked to look at: the realistic world, the ladder running. */
export const DEFAULT_CONFIG: RealisticPageConfig = {
  world: 'realistic',
  rung: 0,
  ladder: true,
  seconds: 30,
  soakMinutes: 0,
  at: undefined,
  clock: undefined,
  panel: true,
  layersOff: [],
  leversOff: [],
  facing: undefined,
  town: undefined,
  route: undefined,
  turn: undefined,
  date: undefined,
  decorations: undefined,
  place: undefined,
  delivery: undefined,
  race: undefined,
  weather: undefined,
  look: undefined,
  cityFar: undefined,
  smooth: undefined,
  scale: undefined,
};

const KNOWN = new Set([
  'world',
  'rung',
  'ladder',
  'seconds',
  'soak',
  'at',
  'clock',
  'panel',
  'layers',
  'levers',
  'facing',
  'town',
  'route',
  'turn',
  'date',
  'decorations',
  'place',
  'delivery',
  'weather',
  'look',
  'race',
  'cityfar',
  'smooth',
  'scale',
]);

/**
 * `?layers=-vegetation,-water` as the layers it switches off — #616.
 *
 * ⚠️ Every entry is a `-` and a name from {@link LAYERS}, and anything else is
 * REFUSED, for the reason every other parameter here is: a typo in a layer's
 * name would otherwise measure every layer on under the name of one that was
 * off, and a row of numbers cannot show that it did. Only `-` exists, because
 * every layer is on unless the URL says otherwise.
 */
function layersFrom(value: string | null): readonly Layer[] {
  return switchedOff('layers', LAYERS, value);
}

/**
 * `?levers=-texture-bias` as the levers it switches off — #619, refused on the
 * same terms as {@link layersFrom} and for the same reason.
 */
function leversFrom(value: string | null): readonly Lever[] {
  return switchedOff('levers', LEVERS, value);
}

/** A `-name,-name` list of `names` switched off, in `names`' order; anything else refused. */
function switchedOff<T extends string>(
  key: string,
  names: readonly T[],
  value: string | null,
): readonly T[] {
  if (value === null) return [];
  const off = new Set<T>();
  for (const entry of value.split(',')) {
    const name = entry.startsWith('-') ? entry.slice(1) : undefined;
    const found = names.find((each) => each === name);
    if (found === undefined) {
      throw new Error(
        `realistic: ${key} is a comma-separated list of -${names.join(', -')}, not "${value}"`,
      );
    }
    off.add(found);
  }
  return names.filter((each) => off.has(each));
}

/** #1542's changes a run switches off, as `scene.ts` §`SceneInput.countrysideOff` takes them. */
export function countrysideWithLevers(leversOff: readonly Lever[]): readonly CountrysideLever[] {
  const off: CountrysideLever[] = [];
  if (leversOff.includes('land-planting')) off.push('planting');
  if (leversOff.includes('land-boundaries')) off.push('boundaries');
  if (leversOff.includes('ground-clutter')) off.push('clutter');
  if (leversOff.includes('hedge-breaks')) off.push('hedge-breaks');
  if (leversOff.includes('small-stones')) off.push('small-stones');
  return off;
}

/**
 * A rung as this run draws it: the product's own, with a lever that works
 * through the rung taken back out — #619. Only `texture-bias` does; the
 * foliage order is the view's, and `realistic-harness.ts` switches it there.
 */
export function rungWithLevers<R extends { readonly textureLodBias: number }>(
  rung: R,
  leversOff: readonly Lever[],
): R {
  return leversOff.includes('texture-bias') ? { ...rung, textureLodBias: 0 } : rung;
}

/**
 * The edge smoothings `?smooth=` takes — #4638: `quality.ts`
 * §`EDGE_SMOOTHINGS`, written out, and `config.test.ts` holds the two equal.
 *
 * ⚠️ **Written out because this module may import nothing but types from
 * `quality.ts`.** The realistic specs import this module into Playwright's
 * Node, and `quality.ts` reaches the scenery's model files, which Node cannot
 * load: with a value imported from it every one of those specs fails to load
 * and its shard reports "No tests found" (#4638's first push did exactly
 * that). {@link rungWithLevers} is generic for the same reason.
 */
export const SMOOTHINGS = ['none', 'fxaa', 'msaa'] as const satisfies readonly EdgeSmoothing[];

/**
 * A rung with this run's pixels — #4638: `?scale=`'s ceiling on its render
 * scale, a plain ceiling (`quality.ts` §`capRenderScale`, which
 * `config.test.ts` holds this equal to on every rung), and `?smooth=`'s edge
 * smoothing in place of its own. The rung itself, the same object, when the
 * URL names neither, so every other run hands the view exactly what it did.
 *
 * ⚠️ **The product caps only its top realistic rung and the stylised ones that
 * way.** Since #4933 a lower realistic rung is a share of what the device starts
 * at (§`deviceRung`), so name its own scale: 0.689 (0.83 × 0.83) for the Android
 * app and 0.556 (0.67 × 0.83) for the iOS app, not the app's starting one.
 */
export function rungWithPixels<
  R extends { readonly renderScale: number; readonly edgeSmoothing: EdgeSmoothing },
>(rung: R, { smooth, scale }: Pick<RealisticPageConfig, 'smooth' | 'scale'>): R {
  const capped =
    scale === undefined || rung.renderScale <= scale ? rung : { ...rung, renderScale: scale };
  return smooth === undefined || capped.edgeSmoothing === smooth
    ? capped
    : { ...capped, edgeSmoothing: smooth };
}

/**
 * Which trees this run loads — #1283, #1294: the generated ones, as the
 * product does; or with `generated-conifers` off the scanned firs beside the
 * generated broadleaves. `realistic-harness.ts` hands it to
 * `three-renderer.ts` §`setRealisticTrees` before the world is loaded.
 *
 * Since #1293 no lever loads a scanned broadleaf: there is none to load.
 */
export function treesWithLevers(leversOff: readonly Lever[]): RealisticTrees {
  return leversOff.includes('generated-conifers') ? 'scanned-conifers' : 'generated';
}

/**
 * Whether this run's world reads the roadside models — #1274: yes, as the
 * product does, unless `roadside-models` is off. `realistic-harness.ts` hands
 * it to `three-renderer.ts` §`setRealisticRoadside` before the world is loaded.
 */
export function roadsideWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('roadside-models');
}

/**
 * Whether this run's world reads a village's litter — #1274: yes, as the
 * product does, unless `litter` is off. `realistic-harness.ts` hands it to
 * `three-renderer.ts` §`setRealisticLitter` before the world is loaded.
 */
export function litterWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('litter');
}

/**
 * Whether this run places and draws the chain-link fence — #1274: yes, as the
 * product does, unless `chain-link` is off. `realistic-harness.ts` hands it to
 * `three-renderer.ts` §`setRealisticChainLink` before the world is loaded, and
 * leaves the town's pieces out with it ({@link townWithChainLink}).
 */
export function chainLinkWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('chain-link');
}

/**
 * `town` as this run's frames read it — #1274: as built, or, with
 * `chain-link` off, with no chain-link pieces, which is the town before them.
 */
export function townWithChainLink<T extends { readonly chainLinkAt?: unknown }>(
  town: T,
  leversOff: readonly Lever[],
): T {
  if (chainLinkWithLevers(leversOff)) return town;
  const without: { chainLinkAt?: unknown } = { ...town };
  delete without.chainLinkAt;
  return without as T;
}

/**
 * Which of the realistic surfaces' shaders this run builds — #1523: both,
 * bounded, as the product does, unless `ground-blend`, `road-wear` or
 * `surface-bounds` is off; and since #4639 the road's own hue and the
 * surfaces' variation, unless `tarmac-hue` or `surface-variation` is; and
 * since #4682 the shade, unless `shade` is.
 * `realistic-harness.ts` hands it to `three-renderer.ts` §`realisticSurfacesOf`.
 */
export function surfacesWithLevers(leversOff: readonly Lever[]): RealisticSurfaces {
  return {
    groundBlend: !leversOff.includes('ground-blend'),
    roadWear: !leversOff.includes('road-wear'),
    bounded: !leversOff.includes('surface-bounds'),
    // #4639: the road's own hue, and the surfaces' variation.
    tarmacHue: !leversOff.includes('tarmac-hue'),
    variation: !leversOff.includes('surface-variation'),
    // #4682: the shade worked out on the device.
    shade: !leversOff.includes('shade'),
  };
}

/** Whether this run draws the realistic world's look — #4639: unless `clear-light` is off. */
export function lookWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('clear-light');
}

/**
 * How this run draws the firs — #1523: after their depth pre-pass, as the
 * product does, unless `fir-prepass` is off. `realistic-harness.ts` hands it
 * to `three-renderer.ts` §`firDepthPrepassOf`.
 */
export function firPrepassWithLevers(leversOff: readonly Lever[]): DepthPrepassMode {
  return leversOff.includes('fir-prepass') ? 'off' : 'drawn';
}

/**
 * How this run draws a tree near the camera — #545: faded out, as the product
 * does, unless `near-tree-fade` is off. `realistic-harness.ts` hands it to
 * `three-renderer.ts` §`nearTreeFadeOf`.
 */
export function nearTreeFadeWithLevers(leversOff: readonly Lever[]): NearTreeFade {
  return leversOff.includes('near-tree-fade') ? 'off' : 'fade';
}

/**
 * Whether this run draws the mapped doors' winter wreath — #1626: as the
 * product does, unless `facade-wreath` is off. `realistic-harness.ts` hands
 * it to `three-renderer.ts` §`facadeWreathOf`.
 */
export function facadeWreathWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('facade-wreath');
}

/**
 * Whether this run builds the mapped windows' reveals — #1659: as the product
 * does, unless `window-reveals` is off. `realistic-harness.ts` hands it to
 * `three-renderer.ts` §`windowRevealsOf`.
 */
export function windowRevealsWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('window-reveals');
}

/**
 * Whether this run builds the mapped walls' overhang shadows — #1658: as the
 * product does, unless `overhang-shadows` is off. `realistic-harness.ts`
 * hands it to `three-renderer.ts` §`overhangShadowsOf`.
 */
export function overhangShadowsWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('overhang-shadows');
}

/**
 * Whether this run builds the mapped facades' trims — #1663: as the product
 * does, unless `facade-trims` is off. `realistic-harness.ts` hands it to
 * `three-renderer.ts` §`facadeTrimsOf`.
 */
export function facadeTrimsWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('facade-trims');
}

/**
 * Whether this run builds the mapped facades' weathering — #1661: as the
 * product does, unless `weathering` is off. `realistic-harness.ts` hands it
 * to `three-renderer.ts` §`weatheringOf`.
 */
export function weatheringWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('weathering');
}

/**
 * Whether this run builds the rooms behind mapped glass — #1662: as the
 * product does, unless `window-rooms` is off. `realistic-harness.ts` hands it
 * to `three-renderer.ts` §`windowRoomsOf`.
 */
export function windowRoomsWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('window-rooms');
}

/**
 * Whether this run builds the procedural lots' weathering and rooms — #1665:
 * as the product does, unless `lot-realism` is off. `realistic-harness.ts`
 * hands it to `three-renderer.ts` §`lotRealismOf`.
 */
export function lotRealismWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('lot-realism');
}

/**
 * Whether this run plans the town's footprints with its urban class — #1634:
 * as the product's press does, unless `urban-class` is off.
 * `realistic-harness.ts` hands the class, or `NO_URBAN_CLASS`, to
 * `footprint-buildings.ts` §`footprintPlans`.
 */
export function urbanClassWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('urban-class');
}

/**
 * Whether this run pitches L-, T-, U- and Z-shaped mapped houses over their
 * 2–3 rectangles — #1660: the product always does; `-split-roofs` plans every
 * footprint by `main`'s rule, every one below 0.85 rectangularity flat. Read
 * at load, as `generated-conifers` is, because plans are built at ride start.
 */
export function splitRoofsWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('split-roofs');
}

/**
 * Whether this run draws the mapped streets off the route, and keeps every
 * footprint off them — #2973: the product always does; `-nearby-streets`
 * draws only the route, its junctions' stubs and its overpasses' roads, and
 * drops no footprint for a street. Read at load for the plans, and every frame
 * for the streets.
 */
export function nearbyStreetsWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('nearby-streets');
}

/**
 * Whether this run gives the town's houses their US archetypes — #1782: the
 * product always does; `-house-archetypes` plans every footprint by `main`'s
 * independent shares. Read at load, as `split-roofs` is.
 */
export function houseArchetypesWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('house-archetypes');
}

/**
 * Whether this run gives the archetypes their roof variants — #1785: the
 * product always does; `-roof-variants` chooses none, every plan as before.
 * Read at load, as `house-archetypes` is.
 */
export function roofVariantsWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('roof-variants');
}

/**
 * Whether this run gives the archetypes their dormers — #1786: the product
 * always does; `-dormer-variants` builds #1588's alone, every plan as before.
 * Read at load, as `roof-variants` is.
 */
export function dormerVariantsWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('dormer-variants');
}

/**
 * Whether this run gives the archetypes their porches and eaves — #1784: the
 * product always does; `-archetype-porches` builds #1589's porches and
 * #1581's eaves, every plan as before. Read at load, as `dormer-variants` is.
 */
export function archetypePorchesWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('archetype-porches');
}

/**
 * Whether this run gives the town's commercial and multi-family footprints
 * their archetypes — #1783: the product always does; `-commercial-archetypes`
 * plans every one as before. Read at load, as `house-archetypes` is.
 */
export function commercialArchetypesWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('commercial-archetypes');
}

/**
 * Whether this run wraps a town's and a city centre's shops, offices and
 * terraced houses in the downtown kit's facade pieces — #3334: the product
 * always does; `-facade-kit` plans every footprint with no wrap. Read at
 * load, as `commercial-archetypes` is.
 */
export function facadeKitWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('facade-kit');
}

/**
 * Whether this run lays a paved apron before each mapped shop's front — #2848:
 * the product always does; `-shop-aprons` plans every footprint with none.
 * Read at load, as `commercial-archetypes` is.
 */
export function shopApronsWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('shop-aprons');
}

/**
 * Whether this run draws each mapped footprint as its building type says —
 * #1791: the product always does; `-building-type` plans every footprint
 * untyped, as before. Read at load, as `house-archetypes` is.
 */
export function buildingTypesWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('building-type');
}

/**
 * Whether this run gives the town's mapped places of worship their steeples —
 * #2021: the product always does; `-steeples` plans every one as #1791's plain
 * civic block. Read at load, as `building-type` is.
 */
export function steeplesWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('steeples');
}

/**
 * Whether this run draws the town's mapped places of worship as churches —
 * #1794: the product always does; `-landmark-churches` plans every one as
 * before, #1791's civic block with #2021's steeple. Read at load, as
 * `steeples` is.
 */
export function landmarkChurchesWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('landmark-churches');
}

/**
 * Whether this run chooses each footprint's house model by its setting —
 * #3251: the product always does; `-house-styles` lets a footprint take any
 * model that fits it, as before. Read at load, as `house-archetypes` is.
 */
export function houseStylesWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('house-styles');
}

/**
 * Whether this run draws the town's mapped town halls and schools as
 * themselves — #1795: the product always does; `-landmark-civic` plans every
 * one as before, #1791's civic block. Read at load, as `landmark-churches` is.
 */
export function landmarkCivicWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('landmark-civic');
}

/**
 * Whether this run infers an untagged rural footprint a barn or a pole
 * building — #2024: the product always does; `-inferred-barns` plans every one
 * as before. Read at load, as `inferred-outbuildings` is.
 */
export function inferredBarnsWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('inferred-barns');
}

/**
 * Whether this run infers a big untagged footprint on a main street
 * commercial — #2026: the product always does; `-inferred-commercial` plans
 * every one as before. Read at load, as `inferred-outbuildings` is.
 */
export function inferredCommercialWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('inferred-commercial');
}

/**
 * Whether this run reads the map's POIs into its footprints — #2975: the
 * product always does; `-map-pois` plans every footprint as it is with none.
 * Read at load, as `building-type` is.
 */
export function mappedPoisWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('map-pois');
}

/**
 * Whether this run infers an untagged footprint a garage or a shed — #2023:
 * the product always does; `-inferred-outbuildings` plans every untagged
 * footprint as before. Read at load, as `building-type` is.
 */
export function inferredOutbuildingsWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('inferred-outbuildings');
}

/**
 * Whether this run reads the town's mapped roof and storey tags — #1790: the
 * product always does; `-mapped-roof-shape` ignores every one, every plan as
 * before. Read at load, as `roof-variants` is.
 */
export function mappedRoofShapeWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('mapped-roof-shape');
}

/**
 * Whether this run paints and clads the town's mapped buildings from their
 * colour and material tags — #1792: the product always does; `-mapped-paint`
 * ignores the four tags, every plan as before. Read at load, as
 * `mapped-roof-shape` is.
 */
export function mappedPaintWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('mapped-paint');
}

/**
 * Whether this run reads the town's mapped start years — #1793: the product
 * always does; `-start-year` ignores every one, every plan as before. Read at
 * load, as `house-archetypes` is.
 */
export function startYearWithLevers(leversOff: readonly Lever[]): boolean {
  return !leversOff.includes('start-year');
}

/** A configuration from a query string. @see RealisticPageConfig */
export function parseConfig(search: string): RealisticPageConfig {
  const params = new URLSearchParams(search);
  for (const key of params.keys()) {
    if (!KNOWN.has(key)) throw new Error(`realistic: unknown parameter "${key}"`);
  }
  const oneOf = <T extends string | number>(key: string, allowed: readonly T[], fallback: T): T => {
    const value = params.get(key);
    if (value === null) return fallback;
    const found = allowed.find((each) => String(each) === value);
    if (found === undefined) {
      throw new Error(`realistic: ${key} is one of ${allowed.join(', ')}, not "${value}"`);
    }
    return found;
  };
  const atLeast = (key: string, fallback: number, minimum: number): number => {
    const value = params.get(key);
    if (value === null) return fallback;
    const number = Number(value);
    if (!Number.isFinite(number) || number < minimum) {
      throw new Error(
        `realistic: ${key} is a number of at least ${String(minimum)}, not "${value}"`,
      );
    }
    return number;
  };
  return {
    world: oneOf('world', ['realistic', 'stylised'] as const, DEFAULT_CONFIG.world),
    rung:
      params.get('world') === 'stylised'
        ? oneOf('rung', [0, 1, 2, 3, 4] as const, DEFAULT_CONFIG.rung)
        : oneOf('rung', [0, 1, 2, 3, 4, 5] as const, DEFAULT_CONFIG.rung),
    ladder: oneOf('ladder', ['1', '0'] as const, '1') === '1',
    seconds: atLeast('seconds', DEFAULT_CONFIG.seconds, 1),
    soakMinutes: atLeast('soak', 0, 0),
    at: params.has('at') ? atLeast('at', 0, 0) : undefined,
    clock: params.has('clock') ? clockFrom(params, atLeast('clock', 0, 0)) : undefined,
    panel: oneOf('panel', ['1', '0'] as const, '1') === '1',
    layersOff: layersFrom(params.get('layers')),
    leversOff: leversFrom(params.get('levers')),
    facing: params.has('facing') ? oneOf('facing', ['sun', 'away'] as const, 'sun') : undefined,
    town: params.has('town')
      ? oneOf(
          'town',
          [
            'mixed',
            'richmond',
            'countryside',
            'terrace',
            'city',
            'city-street',
            'houses',
            'commercial',
            'roofs',
            'typed',
            'untagged',
            'painted',
            'dated',
            'churches',
            'civic',
            'grounds',
            'parks',
            'rail',
            'fields',
            'scenery',
            'pasture',
            'tracks',
            'yards',
            'level',
            'footways',
            'streets',
            'water',
            'pois',
            'settings',
            'skyline',
          ] as const,
          'mixed',
        )
      : undefined,
    route: params.has('route') ? routeFrom(params) : undefined,
    turn: params.has('turn') ? turnFrom(params) : undefined,
    date: params.has('date') ? dateFrom(params.get('date') ?? '') : undefined,
    decorations: params.has('decorations')
      ? oneOf('decorations', ['probe'] as const, 'probe')
      : undefined,
    place: params.has('place') ? oneOf('place', PLACES, 'south') : undefined,
    delivery: params.has('delivery') ? deliveryFrom(params.get('delivery') ?? '') : undefined,
    race: params.has('race') ? raceFrom(params) : undefined,
    weather: params.has('weather')
      ? oneOf('weather', ['rain', 'dusk', 'rain-dusk'] as const, 'rain')
      : undefined,
    look: params.has('look')
      ? oneOf('look', ['overcast', 'rain', 'dusk', 'rain-dusk'] as const, 'dusk')
      : undefined,
    cityFar: params.has('cityfar') ? cityFarFrom(params) : undefined,
    smooth: params.has('smooth') ? oneOf('smooth', SMOOTHINGS, 'none') : undefined,
    scale: params.has('scale') ? scaleFrom(params.get('scale') ?? '') : undefined,
  };
}

/**
 * `?scale=0.83` — #4638: a render-scale ceiling, a number above 0 and at most
 * 1 as `quality.ts` §`readRenderScaleCap` takes one. Anything else REFUSED: a
 * typo would otherwise measure full resolution under a smaller one's name.
 */
function scaleFrom(value: string): number {
  const scale = value.trim() === '' ? Number.NaN : Number(value);
  if (!(scale > 0 && scale <= 1)) {
    throw new Error(
      `realistic: scale is a render-scale ceiling above 0 and at most 1, not "${value}"`,
    );
  }
  return scale;
}

/**
 * The largest candidate `?cityfar=` takes — #1638: **144**, four times
 * `MAPPED_BUILDING_MAX`. The page's range and not a cap: it bounds what a URL
 * makes the belt allocate (`mapped-buildings.ts` §`MappedSelection`), and a
 * reading that wants more is a change to this number in a pull request.
 */
export const CITY_FAR_MOST = 4 * MAPPED_BUILDING_MAX;

/** `?clock=` — #4388: a held frame's moment, so refused on a page that is not held. */
function clockFrom(params: URLSearchParams, clock: number): number {
  if (!params.has('at')) {
    throw new Error('realistic: clock is the moment a held frame is drawn at; name at');
  }
  return clock;
}

/**
 * `?cityfar=72` — #1638. A whole number above `MAPPED_BUILDING_MAX` and at
 * most {@link CITY_FAR_MOST}, beside `town=city`; anything else REFUSED: at or
 * under 36 it adds nothing, and on a road with no town, or a town with no
 * city-centre run, there is no far box to take, so either would measure
 * today's world under a candidate's name.
 */
function cityFarFrom(params: URLSearchParams): number {
  const value = params.get('cityfar') ?? '';
  const cap = Number(value);
  if (!Number.isInteger(cap) || cap <= MAPPED_BUILDING_MAX || cap > CITY_FAR_MOST) {
    throw new Error(
      `realistic: cityfar is a whole number from ${String(MAPPED_BUILDING_MAX + 1)} to ${String(CITY_FAR_MOST)}, not "${value}"`,
    );
  }
  if (params.get('town') !== 'city') {
    throw new Error('realistic: cityfar is a cap on a city centre’s far boxes; name town=city');
  }
  return cap;
}

/**
 * The most of each Delivery piece the product's belt draws:
 * `three-renderer.ts` §`DELIVERY_PIECE_CAPACITY`, restated so that this
 * module loads no renderer; `delivery.test.ts` holds the two equal.
 */
export const DELIVERY_PIECES_MOST = 32;

/**
 * `?delivery=20` — #1815. A whole number from 1 to {@link DELIVERY_PIECES_MOST},
 * and anything else REFUSED: past the belt's capacity it draws the first 32
 * and not the rest, so a URL asking for more would measure 32 under its name.
 */
function deliveryFrom(value: string): number {
  const count = Number(value);
  if (!Number.isInteger(count) || count < 1 || count > DELIVERY_PIECES_MOST) {
    throw new Error(
      `realistic: delivery is a whole number from 1 to ${String(DELIVERY_PIECES_MOST)}, not "${value}"`,
    );
  }
  return count;
}

/**
 * `?race=worst` — #1972, and since #1971 in either world. With
 * `world=stylised` the race is drawn on the scenery-free frame
 * `LAP_RACE_SCENE_DRAW_CALLS` is the ceiling of, so it is REFUSED beside
 * `route`, whose frame is a village's. In the realistic world it is drawn on
 * the route's own frame with its scenery — `route=village` for #1689's hold,
 * as Delivery's measurement is — and held to `LAP_RACE_VILLAGE_DRAW_CALLS`.
 * In both it is refused beside `delivery` (a ride runs one mode) and `town`
 * (a frame it is not).
 */
function raceFrom(params: URLSearchParams): 'worst' {
  const value = params.get('race');
  if (value !== 'worst') throw new Error(`realistic: race is one of worst, not "${String(value)}"`);
  const others =
    params.get('world') === 'stylised' ? ['delivery', 'town', 'route'] : ['delivery', 'town'];
  for (const other of others) {
    if (params.has(other)) {
      throw new Error(`realistic: race and ${other} are two frames; name one of them, not both`);
    }
  }
  return value;
}

/**
 * `?date=2026-10-31` — #1622. REFUSED unless it is a strict `YYYY-MM-DD`
 * naming a real day, on the terms an unknown lever is: a typo would otherwise
 * ride today under the named day, and a screenshot cannot show that it did.
 */
function dateFrom(value: string): CalendarDay {
  const day = parseCalendarDay(value);
  if (day === undefined) {
    throw new Error(`realistic: date is a real day written YYYY-MM-DD, not "${value}"`);
  }
  return day;
}

/**
 * The season this run's view is told — #1622: the URL's `date`, or `today`
 * when it names none, in whichever world; no holiday with `-decorations`, and
 * the route's own nature but with `-nature` (#4860). `realistic-harness.ts` hands it to
 * `GameView.setSeason`, as `GameView` does at a ride's start.
 */
export function seasonWithLevers(
  config: Pick<RealisticPageConfig, 'date' | 'leversOff'>,
  place: { readonly hemisphere: Hemisphere; readonly absLatitude: number },
  today: () => CalendarDay,
): Season {
  const season = seasonOn(
    config.date ?? today(),
    place.hemisphere,
    place.absLatitude,
    !config.leversOff.includes('decorations'),
  );
  return config.leversOff.includes('nature') ? { ...season, nature: NO_SEASON.nature } : season;
}

/**
 * #1624's probe: ONE small box, standing on every anchor of every kind
 * (`decorations.ts` §`ANCHOR_KINDS`), for both holidays. It exists so that
 * the browser gate's "one call for the belt" cannot pass over a belt with
 * nothing in it, and it lives on this page alone: `realistic.html` is built
 * only by `vite.browser.config.ts`, so no rider reaches it. Since #1625 the
 * gate rides Halloween on the product's own pumpkins instead
 * (`realistic-town.browser.spec.ts`); #1626 does the same for winter lights.
 */
const PROBE: DecorationKind = {
  item: 'probe',
  anchors: ANCHOR_KINDS,
  chance: 1,
  radius: 0.15,
  parts: [{ size: [0.3, 0.3, 0.3], at: [0, 0.15, 0], colour: 0xe07a1f, glows: false }],
};

/** {@link PROBE} for every holiday. */
export const PROBE_DECORATIONS: ItemTable = { halloween: [PROBE], 'winter-lights': [PROBE] };

/** What this run decorates with — #1624. `realistic-harness.ts` hands it to `decorationKindsOf`. */
export function decorationsWithConfig(config: Pick<RealisticPageConfig, 'decorations'>): ItemTable {
  return config.decorations === 'probe' ? PROBE_DECORATIONS : HOLIDAY_DECORATIONS;
}

/**
 * `?route=village` — #1559, `?route=out-and-back` — #1996, `?route=signs` — #3279, and `?route=reversal` — #4703. Refused beside
 * `town`, which rides a road of its own: a URL naming both would measure one
 * of them under the other's name.
 */
function routeFrom(params: URLSearchParams): 'village' | 'out-and-back' | 'signs' | 'reversal' {
  const value = params.get('route');
  if (value !== 'village' && value !== 'out-and-back' && value !== 'signs' && value !== 'reversal')
    throw new Error(
      `realistic: route is one of village, out-and-back, signs, reversal, not "${String(value)}"`,
    );
  if (params.has('town')) {
    throw new Error('realistic: route and town are two roads; name one of them, not both');
  }
  return value;
}

/** `?turn=163` — #4703: the degrees {@link routeFrom}'s `reversal` turns back through, left below nought. */
function turnFrom(params: URLSearchParams): number {
  const value = params.get('turn') ?? '';
  if (params.get('route') !== 'reversal') {
    throw new Error('realistic: turn is how sharply route=reversal turns back; ask for both');
  }
  const degrees = Number(value);
  // No leading nought: a turn has one spelling, the one {@link configQuery} writes.
  if (!/^-?[1-9]\d*$/.test(value) || Math.abs(degrees) < 90 || Math.abs(degrees) > 179) {
    throw new Error(`realistic: turn is whole degrees from 90 to 179, either way, not "${value}"`);
  }
  return degrees;
}

/** The query string that reproduces a configuration — the inverse of {@link parseConfig}. */
export function configQuery(config: RealisticPageConfig): string {
  const params = new URLSearchParams();
  if (config.world !== DEFAULT_CONFIG.world) params.set('world', config.world);
  if (config.rung !== DEFAULT_CONFIG.rung) params.set('rung', String(config.rung));
  if (!config.ladder) params.set('ladder', '0');
  if (config.seconds !== DEFAULT_CONFIG.seconds) params.set('seconds', String(config.seconds));
  if (config.soakMinutes !== 0) params.set('soak', String(config.soakMinutes));
  if (config.at !== undefined) params.set('at', String(config.at));
  if (config.clock !== undefined) params.set('clock', String(config.clock));
  if (!config.panel) params.set('panel', '0');
  if (config.layersOff.length > 0) {
    params.set('layers', config.layersOff.map((layer) => `-${layer}`).join(','));
  }
  if (config.leversOff.length > 0) {
    params.set('levers', config.leversOff.map((lever) => `-${lever}`).join(','));
  }
  if (config.facing !== undefined) params.set('facing', config.facing);
  if (config.town !== undefined) params.set('town', config.town);
  if (config.route !== undefined) params.set('route', config.route);
  if (config.turn !== undefined) params.set('turn', String(config.turn));
  if (config.date !== undefined) {
    const { year, month, day } = config.date;
    params.set(
      'date',
      `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    );
  }
  if (config.decorations !== undefined) params.set('decorations', config.decorations);
  if (config.place !== undefined) params.set('place', config.place);
  if (config.delivery !== undefined) params.set('delivery', String(config.delivery));
  if (config.race !== undefined) params.set('race', config.race);
  if (config.weather !== undefined) params.set('weather', config.weather);
  if (config.look !== undefined) params.set('look', config.look);
  if (config.cityFar !== undefined) params.set('cityfar', String(config.cityFar));
  if (config.smooth !== undefined) params.set('smooth', config.smooth);
  if (config.scale !== undefined) params.set('scale', String(config.scale));
  const query = params.toString();
  return query === '' ? '' : `?${query}`;
}

/** The 50th, 90th and 99th percentiles of a sample, nearest-rank. */
export interface Percentiles {
  readonly p50: number;
  readonly p90: number;
  readonly p99: number;
  readonly count: number;
}

/**
 * Nearest-rank percentiles: the smallest sample with at least p% of the
 * samples at or below it. NaN for an empty sample rather than 0 — a frame time
 * of zero reads as "fast", and an empty sample means nothing was timed.
 */
export function percentiles(samples: readonly number[]): Percentiles {
  if (samples.length === 0) return { p50: NaN, p90: NaN, p99: NaN, count: 0 };
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = (p: number): number =>
    sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] as number;
  return { p50: rank(50), p90: rank(90), p99: rank(99), count: sorted.length };
}
