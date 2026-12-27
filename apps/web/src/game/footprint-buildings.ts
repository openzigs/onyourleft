// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A mapped building, planned from its footprint — #1540, ADR 0054 D-5 and D-7.
 *
 * For every footprint in the ride's corridor (`world-data/corridor.ts`, #1539)
 * that passes the placement rules, a plan: walls extruded from the footprint,
 * a plinth that meets the drawn ground, a roof, a door on the wall nearest the
 * road, and the surfaces they wear — triangles by role, the same kind of thing
 * `buildings.ts` §`BuildingPlan` is, naming no rendering library. A footprint
 * is unique, so unlike `buildings.ts`' kinds it cannot be instanced: #1549
 * merges these plans per surface and draws them, and this file only makes them.
 *
 * Plans are built **once, at ride start**, never per frame: `GameView` makes
 * them at the press, and `mapped-buildings.ts` indexes them for #1549's belt.
 * Since #1550 the ride also reads their footprints ({@link mappedTown}): a
 * procedural lot keeps clear of every kept one.
 *
 * ## The placement rules (#1538's P-9), in order
 *
 * The first a footprint fails is its verdict, and every verdict is counted
 * ({@link FootprintVerdicts}) so a review sees what the rules drop:
 *
 * 1. **Kind.** `building` and `building_part`; a `building_part` with a
 *    `min_height` stands on that height and has no plinth.
 * 2. **Land** (#1546): any of the centroid and the footprint's vertices on a
 *    mapped wood, water or park, and it is dropped — `on-excluded-land`.
 *    #2696 (proposed): a park that is a yard — `land-class.ts`
 *    §`YARD_KINDS`, a garden, a lawn, a village green, allotments — is not
 *    one here, so a house touching its own mapped garden is built. A
 *    building inside a mapped park is dropped deliberately: the owner's rule
 *    (ADR 0054 D-5.2) is categorical, and D-5.2's one possible exception is
 *    not taken. #2657: a protected area's boundary (`land-class.ts`
 *    §`PROTECTED_AREA_KINDS`, a national forest drawn round a whole town)
 *    is not a wood or a park, and a footprint on it is built. Since #2754 a
 *    beach or pier inside a park reads as `bare` (`land-class.ts`
 *    §`BARE_KINDS_OVER_LAND`), and is still inside it (`insidePark`, a
 *    mapped park's polygon, not a protected area's), so it is dropped.
 *    ⚠️ Since #2728 also any of them over the open water the scene
 *    DRAWS (`waterways.ts` §`onOpenWater`), which a mapped lake's
 *    shores can lay over mapped land: tested once rule 4 has found the road
 *    each point is beside. ⚠️ Since #3595 **water anywhere under it**, not
 *    only at those points: any mapped water cell the drawn ring meets
 *    (`land-class.ts` §`ringMeetsWater`), and the drawn water read along the
 *    whole drawn outline
 *    ({@link outlineOnOpenWater}). A footprint with a corner on each bank of
 *    a narrow river, and none in it, was built across the river.
 * 3. **The road** (D-5.4): any edge within `landform.ts`
 *    §`ROAD_CLEARANCE_METRES` of ANY stretch of the drawn road, and it is
 *    dropped — `on-road`. The `settlements.ts` §`footprintClearance` measure,
 *    generalised to a polygon: on a hairpin a footprint beside one leg may
 *    reach the other, which is #468's defect.
 *    **3b. The streets** (#2973): any edge within `nearby-streets.ts`
 *    §`NEARBY_STREET_STRUCTURE_MARGIN_METRES` of a mapped street drawn
 *    beside the route (`nearby-streets.ts` §`onNearbyStreet`, its class's
 *    half-width and the margin), and it is dropped — `on-street`. D-5.4's
 *    rule held against every street drawn, not only the ridden one. A
 *    driveway or a parking aisle stops short of a footprint instead, so a
 *    house at the end of its drive is kept.
 * 4. **The ground**: the plinth runs from the lowest drawn ground under the
 *    footprint (`landform.ts` §`terrainHeightAt` at every vertex and the
 *    centroid, the surface the renderer's ground is built from) less
 *    `buildings.ts` §`FOUNDATION_METRES`. Ground that varies by more than
 *    {@link FOOTPRINT_MAX_GROUND_RANGE_METRES} under it — after #1547 has
 *    levelled built-up land — and it is dropped: `too-steep`.
 *    ⚠️ Since #4870 a tower may stand on ground that falls by a tenth of its
 *    mapped height ({@link groundRangeOf}). As a house's 2.5 m, that is held
 *    at its corners and its middle only: a deeper dip between two corners
 *    lowers its foot and does not drop it (#4881). ⚠️ But on a road ridden
 *    twice, a place along its outline where the ground beside the one pass is
 *    more than 2.5 m from the ground beside the other does drop it. It has no
 *    plinth, which would be a cliff: its ground floor is level with the ground before its
 *    door, its walls run on down to its foot, with windows on every whole
 *    storey that stands over the lowest ground, and the ground rises over them
 *    uphill. ⚠️ The door's own wall has none down there. On the densest
 *    built-in route a whole storey of it stands over the ground at 12 of 301
 *    such towers, and drawn with windows they changed 35 pixels of a 1280 by
 *    800 picture at the most, at 3 places of 195 round it (#4881).
 * 5. **Size**: under {@link FOOTPRINT_MIN_AREA} m², a shed the map drew, is
 *    `too-small`; over {@link FOOTPRINT_MAX_AREA} m² is `too-large`.
 * 6. **Simplified** to at most {@link FOOTPRINT_MAX_VERTICES} outer vertices
 *    (`simplifyRing`, {@link FOOTPRINT_SIMPLIFY_METRES} and raised until it
 *    fits). Its holes are kept if the plan still fits its budget, and filled
 *    otherwise. ⚠️ The simplified ring is what rules 3 and 4 measure, since it
 *    is what is drawn; rule 2 reads every vertex of the ring as mapped.
 * 7. **Something under it** (#4861): the rules above judge each part of a
 *    building on its own, so on a slope a tower's wide shaft was dropped and
 *    the small crown mapped on top of it hung in the sky. A part on a
 *    `min_height` that no drawn part holds is brought down onto what is under
 *    it, or, where the gap is taller than the part, dropped: `in-the-air`
 *    (`held-parts.ts`).
 *
 * ## The shape (P-10, P-11; the owner's ruling of 2026-10-21 on #1540)
 *
 * Storeys are the mapped `height` over {@link STOREY_METRES}, rounded, and at
 * least one; two where the height is missing; `L` where the height is
 * Protomaps' levels-derived `3L + 2` (#1629, {@link storeysFor}). The eaves
 * stand at the mapped height where there is one and at the storeys' where
 * there is not. The roof
 * is a gable along the long axis of the footprint's minimum-area rectangle
 * where the footprint is small, rectangular, low and residential or farmland
 * ({@link FOOTPRINT_GABLE_MAX_AREA}, {@link FOOTPRINT_GABLE_MIN_RECTANGULARITY},
 * {@link FOOTPRINT_GABLE_MAX_EAVES_METRES}), and flat behind a
 * {@link PARAPET_METRES} parapet otherwise. **No windows are cut**: a
 * footprint can have forty walls, and the openings `buildings.ts` cuts would
 * not fit in {@link FOOTPRINT_MAX_TRIANGLES}.
 *
 * ## Split roofs (#1660, the owner's ruling (b) of 2026-10-24)
 *
 * The rectangularity gate is not the only way to a pitched roof: a footprint
 * that snaps to 1 to 3 rectangles (`rectilinear-roofs.ts` §`rectanglesOf`) —
 * an L, a T, a U, a Z — passes it, and its roof is one pitched roof a
 * rectangle, at one pitch from one eaves, gable or hip as one draw says for
 * them all. Same-pitch roofs over overlapping rectangles meet in the right
 * valleys by the depth test alone. The gutters, the downpipe and the dormers
 * are the largest rectangle's; the chimney stands on the highest ridge. A
 * one-rectangle split is the minimum-area rectangle where it is that to a
 * centimetre, so a rectangle plans as before, and its snapped self otherwise,
 * so no roof hangs over a notch. A split roof that would not fit the caps is
 * planned flat, never truncated. `?levers=-split-roofs`
 * ({@link FootprintPlanOptions}) is `main`'s rule.
 *
 * ## The detail (#1581, the owner's ruling of 2026-10-22)
 *
 * #1549 drew these plans as boxes, and the owner's verdict was that they
 * "look terrible and do not have enough variety". Since #1581:
 *
 * - **Windows and a front door, in no triangle.** Every wall vertex carries
 *   its place in whole bays and storeys and where the eaves are
 *   ({@link FACADE_FLOATS}), and `three-renderer.ts` §`withFacade` draws a
 *   window in every bay of every storey from `facade.ts`' layout, and the
 *   door and its surround on the door's quad ({@link DOOR_FACE}). No window
 *   stands behind the door, nor above the eaves.
 * - **The roof's shape**, seeded: a gable or a hip ({@link HIP_SHARE}) at one
 *   of {@link ROOF_PITCHES_DEGREES}, overhanging at the eaves and the verges,
 *   with painted soffits and fascias (`trim`).
 * - **A chimney** on most pitched houses ({@link CHIMNEY_SHARE}) and **a
 *   canopy over the front door** on about half, on posts or brackets
 *   ({@link PORCH_SHARE}), only where it stands clear of the road.
 * - **Paint**, seeded per plan from its footprint and never a neighbour's
 *   (`paintTown`, {@link PAINT_NEIGHBOUR_METRES}): `building-paint.ts`.
 *
 * ## The US house (#1588, the owner's ruling of 2026-10-22)
 *
 * A residential plan is drawn as a US house, mostly in the shader, so that it
 * costs no download. Each vertex carries its face's cladding and its windows'
 * style ({@link STYLE_FLOATS}) besides its facade:
 *
 * - **Clapboard** on most houses' walls ({@link SIDING_SHARE}), its courses
 *   {@link CLAPBOARD_COURSE_METRES} apart, seeded, in `render`'s eight house
 *   paints; brick and render stay for the rest and for every other use.
 * - **Asphalt shingles** on most pitched roofs ({@link SHINGLE_SHARE}), in
 *   `building-paint.ts` §`SHINGLE_PAINTS`; clay tile and slate for the rest.
 * - **Double-hung sash windows** on every residential wall, paired in a wide
 *   bay, a picture window beside the door of some single-storey houses
 *   ({@link PICTURE_SHARE}), and shutters on some ({@link SHUTTER_SHARE}):
 *   `facade.ts` lays them out.
 * - **A foundation band** of block or brick under a clapboard house.
 * - **A garage** on some wide fronts ({@link GARAGE_SHARE}): a panelled door
 *   over an end bay of the front, and a driveway from it to the road's edge,
 *   kept off every other footprint.
 * - **Gutters and a downpipe** under a pitched roof's eaves, and **dormers**
 *   on a steep one ({@link DORMER_MIN_PITCH_DEGREES}).
 *
 * ⚠️ **Since #1782 each share above is a house archetype's to set.** A
 * residential footprint that fits a ranch, a Cape, a Colonial, a Foursquare, a
 * bungalow or a gable-front farmhouse (`house-archetypes.ts`) is drawn only
 * inside that archetype's features — its roof, pitches, porch, shutters,
 * picture window, dormers, garage and cladding together — on the same seeded
 * streams; every other one is `unknown` and takes the shares named here, byte
 * for byte ({@link FootprintPlanOptions}'s `houseArchetypes`, the realistic
 * page's `-house-archetypes`). An archetype's plan over a cap gives up its
 * dormers, then its porch, and is never truncated.
 *
 * ## Roof variants (#1785, the owner's ruling D2 of 2026-10-27)
 *
 * Four roofs besides the gable and the hip, each on a rectangle and on each
 * of #1660's split rectangles ({@link variantRoof}): a **gambrel**, two
 * pitches a side ({@link GAMBREL}); a **half-hipped** gable, clipped at its
 * top by a small hip ({@link HALF_HIP}); a **saltbox**, its ridge toward the
 * front and its back slope the long one ({@link SALTBOX}); and a
 * **side-hipped** roof, a hip at one end and a gable at the other. An
 * archetype wears one on a seeded share of its footprints (`house-archetypes.ts`
 * §`ARCHETYPE_FEATURES`' `roofVariant`): the farmhouse a gambrel, the Colonial
 * a saltbox, the bungalow a half-hipped gable and the ranch a side-hipped
 * roof; `unknown` never does. Every eave stays at the mapped height (ADR
 * 0054's amendment of 2026-10-24), every roof edge meets the walls' top ring,
 * and the roofs use the `roof`, `wall` and `trim` roles and surfaces there
 * were: no draw call, no byte, no shader term. Dormers stand on a half-hipped
 * and a side-hipped roof, whose slopes are the gable's, and are not built on
 * a gambrel or a saltbox. A variant that would pass a cap falls back to the
 * plain roof, then as before to the flat one ({@link FootprintPlanOptions}'s
 * `roofVariants`, the realistic page's `-roof-variants`). Every builder here
 * was written fresh for this project; none is ported.
 *
 * ## Mapped roofs and storeys (#1790, the owner's rulings D2 and D4 of 2026-10-27)
 *
 * Where #1789 carries a footprint's `roof:shape`, the plan draws it
 * ({@link MAPPED_ROOFS}) in place of the archetype's or the seeded roof: flat,
 * a gable, a hip (a `pyramidal` and a `mansard` one too), one of #1785's
 * variants, or a `skillion`, one slope at the porch's shed pitch
 * ({@link SKILLION_PITCH_DEGREES}). A pitched tag is drawn on a rectangle and
 * on #1660's L, T, U and Z, and on no other shape, which keeps today's roof;
 * a terraced footprint keeps its flat roof and cornice. On a rectangle,
 * `roof:orientation=across` and `roof:direction` turn a gable's ridge
 * ({@link roofTurnedOf}), and a skillion slopes down toward its
 * `roof:direction`. `building:levels` is a footprint's storey count, its eaves
 * still at the mapped height ({@link storeyMetresOf}), and `roof:levels` of 1
 * or more admits dormers below their least pitch. A tagged roof over a cap
 * falls back to the plain roof, then to the flat one, as a variant does.
 * Every footprint with none of these tags is planned as before, byte for
 * byte, and so is every one with `?levers=-mapped-roof-shape`
 * ({@link FootprintPlanOptions}' `mappedRoofShape`).
 *
 * The near level stays inside {@link FOOTPRINT_MAX_TRIANGLES} and the far
 * level's walls and roof inside {@link FOOTPRINT_MAX_FAR_TRIANGLES} (since
 * #2761 the far level draws the plinth beside them): a house's
 * detail is about 40 triangles, and since #1588 about 60 more — gutters, a
 * downpipe, dormers, a garage door and a driveway — and none of it is on the
 * far level but the roof's overhang.
 *
 * ## The main street (#1590, the owner's ruling of 2026-10-22)
 *
 * A commercial plan — land the map calls commercial or anything
 * built up but houses and industry ({@link footprintUse}) — is drawn as a
 * main-street shop, mostly in the shader, so it costs no download:
 *
 * - **Its windows** are taller ({@link STYLE_COMMERCIAL}, `facade.ts`
 *   §`COMMERCIAL_WINDOW`), every storey.
 * - **A shop front** over the ground storey of the wall the door is on, where
 *   that wall is at least {@link SHOP_FRONT_MIN_WALL_METRES} long: one quad,
 *   a centimetre proud ({@link FACADE_SHOPFRONT}), on which the shader draws
 *   glass across most of the wall, a stall riser, mullions and a transom; the
 *   door in its middle is a shop's glazed door in a recess.
 * - **A sign band** over it ({@link FACADE_SIGN}): one quad, a plain panel in
 *   a seeded `building-paint.ts` §`SIGN_PAINTS` in its moulding. **No text,
 *   brand or logo.**
 * - **An awning** on a seeded share of shop fronts ({@link AWNING}'s
 *   `share`): a sloped canvas quad, its underside, a valance and two cheeks,
 *   striped or plain ({@link FACADE_AWNING}), and none where it would reach
 *   the road's clearance.
 * - **A cornice** along the top of its flat roof's parapet ({@link CORNICE}),
 *   in the trim's paint: a front, a soffit and a top along each outer wall,
 *   so about 24 triangles on a rectangle; dropped from a plan it would put
 *   past {@link FOOTPRINT_MAX_TRIANGLES}.
 *
 * - **An apron** (#2848, the owner's ruling of 2026-11-18): the ground before
 *   its front paved from the wall to the kerb, where the kerb is within 12 m
 *   and no footway is mapped before it — `shop-aprons.ts` says which fronts
 *   and where; {@link layAprons} lays them once every plan is made, so each
 *   keeps off every porch and driveway. The driveway's paving
 *   ({@link CLAD_PAVING}), 5 cm over the drawn ground.
 *
 * The shop front, the sign and the awning are `shopfront`, which wears the
 * walls and is painted by the shader alone; the cornice is `trim`; the apron
 * is `apron`, which wears the walls too. None of it is on the far level.
 *
 * ## The front porch (#1589, the owner's ruling of 2026-10-22)
 *
 * About half of the residential houses with a front door have a **front
 * porch** round it ({@link FRONT_PORCH}'s `share`, seeded per footprint), laid
 * out by `porch.ts`: a deck at the floor's height, three or four posts under
 * a header, a shed or hip roof tied to the wall under the eaves, a railing
 * whose rails and balusters the shader draws ({@link FACADE_RAILING}), and two
 * or three steps down to the ground. It replaces #1581's canopy, keeps clear
 * of the garage's bay, and keeps #1540's road clearance: a porch that would
 * reach within {@link ROAD_CLEARANCE_METRES} of the drawn road is shortened,
 * and dropped where it still would ({@link frontPorchOf}). Its roof is
 * `porch-roof` and wears the house's roof; its steps and fascia are
 * `porch-trim`, and the rest is `porch`, all painted in the trim. About 75 to
 * 100 triangles, none of them on the far level.
 *
 * ⚠️ **A porch's triangles are written the first time they are read**, not at
 * the press ({@link FootprintPlan.triangles}): writing them was a third of
 * #1540's 400 ms town (`corridor.browser.spec.ts`), 1 041 porches in its
 * 2 000 footprints, where the most a refill reads is a few dozen. Whether a
 * plan has one, and how many triangles, is decided at the press like
 * everything else.
 *
 * ## Terraces (#1635, epic #1628)
 *
 * In a `town` or a `city-centre` ({@link TERRACE_CLASSES}, #1633's class), two
 * kept footprints whose edges lie on one line — within
 * {@link PARTY_WALL_OFFSET_METRES} and {@link PARTY_WALL_ANGLE_DEGREES} —
 * for at least {@link PARTY_WALL_MIN_OVERLAP_METRES} share that stretch as a
 * **party wall** ({@link partyWallsOf}, found in a grid of edges, never by
 * testing every pair). So every footprint is measured before any is built.
 * A party wall has no window, door or shutter: where the two are the same
 * height ({@link PARTY_WALL_SAME_HEIGHT_METRES}) neither draws it, and where
 * they are not only the taller draws it, above the lower roof. A terraced
 * roof is flat behind its parapet under #1590's cornice, whatever P-11 says,
 * and the row reads as one street wall. Elsewhere nothing changes — but for a
 * footprint mapped as a `terrace` (#1791), which is a candidate in any class.
 *
 * ## The mapped building type (#1791)
 *
 * Where #1789 delivers a footprint's `building_type` or `landmark`, its family
 * (`building-types.ts`) overrides the land-use guess ({@link footprintUse})
 * and picks the archetypes it may be: a garage, a shed or a barn stops being
 * drawn as a house, a church or a school as a house or a shop, a shop on
 * residential land is one. Untyped, every plan is as before
 * ({@link FootprintPlanOptions.buildingTypes}, the page's `-building-type`).
 *
 * Where a typed footprint also carries #1790's tags, the tag wins over what
 * the type would choose by default: a mapped `roof:shape` over a barn's
 * gambrel, a civic block's hip or a garage's gable, and a mapped
 * `building:levels` over a garage's or a shed's one storey — and a
 * `residential` footprint is resolved to apartments or a house from those
 * levels. Everything else the type sets stays: a barn's planks and steep
 * pitch, an outbuilding's blind walls and garage door, a civic block's plain
 * door. Each lever switches its own half alone.
 *
 * ## A place of worship's steeple (#2021, the owner's ruling of 2026-11-02)
 *
 * A mapped place of worship — the `worship` landmark, or a church, a chapel
 * or a cathedral (`building-types.ts` §`isWorship`) — is #1791's civic block
 * with a **steeple** ({@link STEEPLE}, {@link steepleSiteOf}): a square tower
 * at the end of the footprint's long axis away from its front door (the
 * owner's ruling of 2026-11-03; seeded where the door is midway), a touch
 * proud of the end wall, stepped inward until it stands on the footprint,
 * rising above the
 * roof under a pyramidal spire. Its tower is `wall` in the walls' cladding and
 * its spire `roof`, so it costs 12 triangles, on the far level too, and no
 * draw call. Since #2100 a belfry's band rings the tower's top, capped and
 * painted in the trim's paint (`trim`: 24 triangles in all near, 12 far, still
 * no draw call), the tower stands 6 m over the roof, the spire is shaded as a
 * slope a touch steeper than the town's roofs, and a church with a steeple
 * roofs in `slate`, so its spire is never the flat roof's gravel. Over a cap it is left off
 * before a courtyard's holes are. A
 * footprint too narrow or too short for a tower beside a nave has none, and so
 * has every one with `?levers=-steeples` ({@link FootprintPlanOptions}'
 * `steeples`).
 *
 * ## Inferred types (#2023, spike 0033, the owner's ruling of 2026-11-02)
 *
 * A footprint with no mapped type or landmark may be **inferred** one
 * ({@link footprintKindOf}), which then feeds #1791's table as a mapped type
 * does — and **never over a mapped one**: a footprint of 12 to 20 m² is a
 * shed, and one of 20 to 75 m², roughly square and rectangular, with a
 * house-sized footprint within 40 m that stands nearer the street, is a
 * garage. That house must be one the planner keeps and draws (the owner's
 * ruling of 2026-11-03): one it drops is no neighbour, so no garage stands
 * alone in a field. The street is the nearest ground one that is neither a service road
 * nor a highway (spike 0033: the nearest road to a small footprint is mostly
 * its own drive). A mapped `roof:shape`, `building:levels` or height still
 * beats the inferred garage's roof and storey, as it beats a mapped one's.
 * Since #2024, on a `rural` stretch, one of 100 m² or more, rectangular, at
 * least 40 m back from the street and behind a house-sized footprint within
 * 80 m is a **barn** — planks under a gambrel on a seeded share, a steep gable
 * on the rest — and over 250 m² a **pole building**: corrugated walls with no
 * window, a plain door, and a low 20° gable in grey `slate` at any size.
 * Since #2026, on a `village` or `town` stretch, one of 1 000 m² or more within
 * 50 m of a primary, secondary or tertiary street is **commercial**, and drawn
 * as a mapped shop; the issue's parking half is dropped, since no parking
 * polygon reaches the corridor (spike 0033).
 * Only while the type is read; untagged footprints no rule calls are planned
 * as before, and so is every one with `?levers=-inferred-outbuildings`,
 * `-inferred-barns` or `-inferred-commercial` ({@link FootprintPlanOptions}'
 * `inferredOutbuildings`, `inferredBarns`, `inferredCommercial`), each for its
 * own rule. A plan says what it
 * was inferred ({@link FootprintPlan.family}, {@link FootprintPlan.inferred}).
 *
 * ## Mapped colours and materials (#1792, the owner's ruling D4 of 2026-10-27)
 *
 * A mapped `building:material` puts the walls on one of the belt's own
 * surfaces ({@link MAPPED_WALL_SURFACES}) — or `wood` in clapboard, or `glass`
 * a tower's curtain wall ({@link STYLE_GLAZED}) at any urban class — over the
 * archetype's cladding and every seeded share; a pitched roof's
 * `roof:material` its roof ({@link MAPPED_ROOF_SURFACES}, `asphalt` the
 * shingles). `stone`, which no surface reads as, and a `concrete` roof are not
 * read. A mapped `building:colour` or `roof:colour` — an index into the
 * profile's palette — paints the wall or the roof the nearest entry its
 * surface's list already has (`building-paint.ts` §`mappedPaintEntry`), and
 * `paintTown` never moves it, so two tagged neighbours in one colour are
 * painted alike. No surface, paint, uniform or draw call is added. Untagged
 * footprints are planned as before, and so is every one with
 * `?levers=-mapped-paint` ({@link FootprintPlanOptions}' `mappedPaint`).
 *
 * ## The surfaces
 *
 * By the land use under the centroid ({@link FootprintUse}, from `land-class.ts`
 * §`kindAt`), with #1548's town surfaces (`render`, `concrete`, `flat-roof`) in
 * the places #1548 named: {@link wallSurfaceOf}, {@link roofSurfaceOf}.
 *
 * ## Bounded
 *
 * The plans are bounded by the corridor's buildings, which #1544 bounds at
 * 60 000 a corridor, and each plan by {@link FOOTPRINT_MAX_TRIANGLES}. No
 * coordinate is formatted into any string here.
 */

import type { RouteProfile } from '@onyourleft/domain';
import {
  BUILDING_FIELD_RULES,
  NO_BUILDING_FIELDS,
  simplifyRing,
  triangulate,
  type BuildingFeature,
  type PoiClass,
  type Ring,
  type RoofMaterial,
  type RoofShape,
  type StreetFeature,
  type WallMaterial,
} from '@onyourleft/map-features';

import {
  AWNING_PAINTS,
  DOOR_PAINTS,
  MAPPED_PALETTE,
  mappedPaintEntry,
  paintsOf,
  roofPaintsOf,
  SHINGLE_SHARE,
  SIDING_SHARE,
  SIGN_PAINTS,
  TRIM_PAINTS,
} from './building-paint';
import {
  apartmentArchetypeOf,
  buildingArchetypeOf,
  GARDEN_APARTMENT_FEATURES,
  MAIN_STREET_AWNING_SHARE,
  MODERN_FLATS_FEATURES,
  modernFlatsFit,
  type BuildingArchetypeInput,
  type PlanBuildingArchetype,
} from './building-archetypes';
import {
  BARN_FEATURES,
  buildingFamilyOf,
  CIVIC_FEATURES,
  INFERRED_BARN_FEATURES,
  isWorship,
  OUTBUILDING_FEATURES,
  POLE_BUILDING_FEATURES,
  resolvedFamily,
  type BuildingFamily,
} from './building-types';
import { DOOR, FOUNDATION_METRES, PLINTH_TOP_METRES } from './buildings';
import {
  chainLinkPieces,
  clippedHedgedGrounds,
  clippedHedgePieces,
  fencedGrounds,
  noiseBarrierPieces,
  timberFencedGrounds,
  timberFencePieces,
  type ChainLinkPiece,
} from './chain-link';
import {
  JUNCTION_MIN_ANGLE_DEGREES,
  JUNCTION_TOLERANCE_METRES,
  widthClassOf,
} from './cross-streets';
import type { AnchorKind } from './decorations';
import { pavementSides } from './footways';
import {
  FRONT_PORCH,
  fullPorchSpanOf,
  hipFits,
  porchPieces,
  porchPitchOf,
  porchReachOf,
  porchSpanOf,
  porchStepsOf,
  porchTriangleCount,
  type PorchPiece,
  type PorchPoint,
  type PorchSpec,
} from './porch';
import {
  ARCHETYPE_DROPS,
  archetypeFeaturesOf,
  contemporaryArchetypeOf,
  droppedFeatures,
  footprintShapeOf,
  houseArchetypeOf,
  SEEDED_FEATURES,
  type ArchetypeFeatures,
  type FeatureShare,
  type DormerCall,
  type DormerKind,
  type PlanHouseArchetype,
  type RoofVariant,
} from './house-archetypes';
import {
  kitKindOf,
  kitWallCount,
  kitWallShadeOf,
  wrapFootprint,
  type KitStretch,
  type KitWrap,
} from './facade-kit';
import {
  frontOf,
  HOUSE_MODELS,
  houseModelIndexOf,
  houseModelsFitting,
  houseStyleOf,
  placeHouseModel,
  type HouseModel,
  type HousePlacement,
} from './house-models';
import { MASONRY_TINT, packedInstanceTint } from './instance-tint';
import {
  insidePark,
  kindAt,
  parkProperNear,
  ringMeetsWater,
  type LandClass,
  type LandClassMask,
} from './land-class';
import {
  ROAD_CLEARANCE_METRES,
  TERRAIN_COLUMN_OFFSETS,
  ridesARoadTwice,
  terrainHeightAt,
} from './landform';
import {
  inWater,
  onOpenWater,
  OPEN_WATER_STEP_METRES,
  openWaterNear,
  waterways,
} from './waterways';
import {
  CHURCH,
  CHURCH_FEATURES,
  churchFits,
  civicLandmarkFits,
  civicLandmarkOf,
  CUPOLA,
  spireApexOf,
  spireIsMapped,
} from './mapped-landmarks';
import {
  NEARBY_STREET_STRUCTURE_MARGIN_METRES,
  nearbyStreetsSteps,
  NO_NEARBY_STREETS,
  onNearbyStreet,
  type NearbyStreets,
} from './nearby-streets';
import { REALISTIC_KIT_WRAP_TRIANGLES, REALISTIC_TRIANGLES } from './realistic-budget';
import { rectanglesOf, type Rectangle } from './rectilinear-roofs';
import type { StructureSurface } from './realistic-assets';
import {
  drawnRoadPoints,
  nearestOnDrawnRoad,
  nearestInRoadSquare,
  nearestOnWholeRoad,
  roadSegmentsNear,
  roadSquareNear,
  squaredToSegment,
  type BesideTheRoad,
  type DrawnRoadPoints,
  type RoadSquare,
} from './road-grid';
import { scatterSeed } from './scatter';
import { wrappedCell } from './scenery-anchor';
import {
  APRON,
  ApronObstacles,
  apronTriangles,
  shopApron,
  type ApronSite,
  type AlongRoute,
  type ShopApron,
} from './shop-aprons';
import {
  BOUNDARY_PIECE_METRES,
  FIELD_EDGE_LATERAL_METRES,
  footprintIndexOf,
  LOT_FLOATS,
  lotSpacing,
  lotStands,
  placeLot,
  type MappedTown,
} from './settlements';
import { CITY_PAVEMENT_WIDTH_METRES, cityPavementOn, KERB_LATERAL_METRES } from './streets';
import { slotHash, uniformFrom } from './seeded';
import { finished, type Steps } from './steps';
import { heldParts, type Held, type Piece } from './held-parts';
import {
  drawnRoadFrame,
  RETRACE_OVERLAP_METRES,
  RETRACE_RATIO,
  ROAD_WIDTH_METRES,
  type CorridorOrigin,
} from './terrain';
import type { UrbanClass, UrbanClassMap } from './urban-class';
import type { WorldCorridor } from './world-data/corridor';

/** What became of a footprint: planned, or the rule that dropped it. */
export type FootprintVerdict =
  | 'kept'
  | 'on-excluded-land'
  | 'on-road'
  | 'on-street'
  | 'too-steep'
  | 'too-small'
  | 'too-large'
  | 'in-the-air';

/**
 * Every verdict, in the rules' order.
 *
 * @test-facing held by `footprint-buildings.test.ts`, which names each verdict
 * the fixture comes to; the ride reads only the kept plans
 */
export const FOOTPRINT_VERDICTS: readonly FootprintVerdict[] = [
  'kept',
  'on-excluded-land',
  'on-road',
  'on-street',
  'too-steep',
  'too-small',
  'too-large',
  'in-the-air',
];

/** How many footprints came to each verdict. */
export type FootprintVerdicts = Readonly<Record<FootprintVerdict, number>>;

/**
 * The parts a plan's triangles are made of — #1549 dresses each by its
 * surface. Since #1581: `chimney`, a stack on a pitched house, and `trim`, the
 * painted timber — a roof's soffits and fascias, and a porch. Since #1588:
 * `dormer`, a dormer's front and cheeks, which wear the walls; `dormer-roof`,
 * its roof, which wears the roof; and `driveway`, the paved strip from a
 * garage to the road, which the shader paints. A garage's door is a `door`,
 * and the gutters and the downpipe are `trim`. Since #1589: `porch`, a front
 * porch's deck, ceiling, posts and railing, painted and wearing the walls;
 * `porch-roof`, its roof, which wears the roof; and `porch-trim`, its steps
 * and its fascia, painted in the trim as `trim` is. Since #1590: `shopfront`, a
 * shop's front, its sign band and its awning, which wear the walls and which
 * the shader paints; a commercial roof's cornice is `trim`. Since #2206: `spire`,
 * a steeple's or a cupola's pyramid, which wears `slate` whatever the roof does
 * (the owner's ruling: a tagged roof material is the nave's only). Since #2848:
 * `apron`, the paving before a shop's front from its wall to the kerb
 * (`shop-aprons.ts`), which wears the walls and which the shader paints as it
 * paints a driveway.
 */
export type FootprintRole =
  | 'wall'
  | 'plinth'
  | 'roof'
  | 'parapet'
  | 'door'
  | 'chimney'
  | 'trim'
  | 'dormer'
  | 'dormer-roof'
  | 'driveway'
  | 'shopfront'
  | 'porch'
  | 'porch-roof'
  | 'porch-trim'
  | 'spire'
  | 'apron';

/** Every {@link FootprintRole}, in a fixed order. */
export const FOOTPRINT_ROLES: readonly FootprintRole[] = [
  'wall',
  'plinth',
  'roof',
  'parapet',
  'door',
  'chimney',
  'trim',
  'dormer',
  'dormer-roof',
  'driveway',
  'shopfront',
  'porch',
  'porch-roof',
  'porch-trim',
  'spire',
  // #2848: last, so it moves no earlier role's place in any walk of them.
  'apron',
];

/**
 * A front porch's roles — #1589, written the first time they are read
 * ({@link FootprintPlan.triangles}).
 */
export const PORCH_ROLES: readonly PorchRole[] = ['porch', 'porch-roof', 'porch-trim'];

/** One of {@link PORCH_ROLES}. */
export type PorchRole = Extract<FootprintRole, 'porch' | 'porch-roof' | 'porch-trim'>;

/** The surface a steeple's or a cupola's spire wears — #2206: slate, whatever the plan's roof is. */
export const SPIRE_SURFACE: StructureSurface = 'slate';

/** The roles that wear a plan's roof surface — #1588, #1589; every other wears its wall surface. */
export const ROOF_ROLES: ReadonlySet<FootprintRole> = new Set([
  'roof',
  'dormer-roof',
  'porch-roof',
]);

/**
 * What a vertex tells the facade shader — #1581, four floats: `u` and `v`,
 * then `top` and `skip`. `three-renderer.ts` §`withFacade` draws from them,
 * so a window costs no triangle, no texture and no draw call.
 *
 * - **`top > 0`, a windowed wall.** `u` counts bays round the wall, a window
 *   in each, every wall's bays a whole number laid end to end
 *   ({@link baysOf}); `v` counts storeys up from the floor. A window stands
 *   in every bay of every storey whose window top is at most `top` storeys up,
 *   which is the eaves — so none is cut by a roof. On the ground storey,
 *   bay `skip` has none: the front door is there (−1 where it is not).
 * - **`top = 0`, plain**: the photograph and nothing on it. Since #1679 a
 *   parapet's outer face under a cornice has its `skip` the cornice's lower
 *   edge, in storeys above the floor, as its `v` is; every other plain face's
 *   is −1.
 * - **`top = −1`, a door**: `u` and `v` across its quad, `[0, 1]`, which
 *   holds the leaf and its surround ({@link DOOR_SURROUND_METRES}).
 * - **`top = −2`, paint**: the trim's colour in place of the photograph.
 * - **`top = −3`, a dormer's front**, and **`top = −4`, a garage's door**
 *   (#1588): `u` and `v` in metres across the face and up it, from its
 *   lower left corner; the style says how wide and how high
 *   ({@link STYLE_FLOATS}).
 * - **`top = −6`, a shop front; `−7`, a sign band; `−8`, an awning** (#1590):
 *   `u` and `v` in metres across the face and up it (down an awning's slope);
 *   the style's `width` is the face's width, and its `extra` a shop front's or
 *   a sign's height, or an awning's paint; a sign's `flags` are its paint, and
 *   an awning's 1 where it is striped. Since #1679 a shop front's `skip` is
 *   the awning's depth over it, in metres, and 0 where it has none.
 * - **`top = −5`, a porch's railing** (#1589): `u` and `v` in metres along
 *   it and up it; the style's `width` is its length and its `extra` its
 *   height.
 *
 * On a plain face whose cladding has courses (`clad` ≥ {@link CLAD_SHINGLE}),
 * `u` and `v` are metres across and up the face too: along a roof's eaves and
 * up its slope, along a plinth and down from the floor, across a driveway and
 * along it. A clapboard wall's are the bays and storeys above.
 */
export const FACADE_FLOATS = 4;

/** `top` of a plain face. @see FACADE_FLOATS */
export const FACADE_PLAIN = 0;
/** `top` of a door's face. @see FACADE_FLOATS */
export const FACADE_DOOR = -1;
/** `top` of a painted face. @see FACADE_FLOATS */
export const FACADE_PAINT = -2;
/** `top` of a dormer's front — #1588. @see FACADE_FLOATS */
export const FACADE_DORMER = -3;
/** `top` of a garage's door — #1588. @see FACADE_FLOATS */
export const FACADE_GARAGE = -4;
/** `top` of a shop front — #1590. @see FACADE_FLOATS */
export const FACADE_SHOPFRONT = -6;
/** `top` of a sign band — #1590. @see FACADE_FLOATS */
export const FACADE_SIGN = -7;
/** `top` of an awning's canvas — #1590. @see FACADE_FLOATS */
export const FACADE_AWNING = -8;
/** `top` of a porch's railing — #1589. @see FACADE_FLOATS */
export const FACADE_RAILING = -5;

/**
 * What a vertex tells the shader of its face's cladding and its windows'
 * style — #1588, four floats after the facade's: `clad`, `flags`, `width` and
 * `extra`.
 *
 * - **`clad`**: what the face is clad in, `CLAD_*`, in its integer part; for
 *   clapboard and shingles the course, in metres, in its fraction (a course is
 *   under a metre). {@link CLAD_PHOTOGRAPH} is the surface's photograph.
 * - **`flags`**, summed: {@link STYLE_SASH} (US double-hung windows rather
 *   than #1581's casements), {@link STYLE_SHUTTERS}, {@link STYLE_EAVES} (an
 *   overhanging roof shades the wall's top) and
 *   {@link STYLE_BRICK_FOUNDATION} (a clapboard wall's foundation band is
 *   brick, not block); since #1661 {@link STYLE_FLAT_ROOF} (a parapet above);
 *   since #1636 {@link STYLE_GLAZED} (a tower's curtain wall); since #1679
 *   {@link STYLE_CORNICE} (a cornice over the parapet).
 * - **`width`**: a windowed wall's bay, in metres — what pairs its windows;
 *   a dormer's or a garage's face's width.
 * - **`extra`**: a windowed wall's picture-window bay on the ground storey,
 *   or −1; a dormer front's height; a garage door's leaf's height.
 */
export const STYLE_FLOATS = 4;

/** Where a vertex's facade floats start, after its position, normal and texture coordinate: **8**. */
export const FACADE_OFFSET = 3 + 3 + 2;

/** Where a vertex's style floats start, after its facade: **12**. @see STYLE_FLOATS */
export const STYLE_OFFSET = FACADE_OFFSET + FACADE_FLOATS;

/**
 * How many floats one vertex of a plan's triangles is: **16** — position
 * (three), normal (three), texture coordinate (two), since #1581 the facade's
 * four ({@link FACADE_FLOATS}) and since #1588 the style's four
 * ({@link STYLE_FLOATS}), in that order. Three vertices a triangle and no
 * index: the triangles are appended into #1549's merged buffers, whose
 * indices are theirs to write.
 */
export const FOOTPRINT_VERTEX_FLOATS = STYLE_OFFSET + STYLE_FLOATS;
/** `clad`: the surface's photograph, as #1581 drew every face. @see STYLE_FLOATS */
export const CLAD_PHOTOGRAPH = 0;
/** `clad`: clapboard siding, its course in the fraction. @see STYLE_FLOATS */
export const CLAD_CLAPBOARD = 1;
/** `clad`: asphalt shingles, their course in the fraction. @see STYLE_FLOATS */
export const CLAD_SHINGLE = 2;
/** `clad`: concrete block, a foundation. @see STYLE_FLOATS */
export const CLAD_BLOCK = 3;
/** `clad`: brick, a foundation. @see STYLE_FLOATS */
export const CLAD_BRICK = 4;
/** `clad`: concrete paving, a driveway. @see STYLE_FLOATS */
export const CLAD_PAVING = 5;

/** `flags`: US double-hung sash windows. @see STYLE_FLOATS */
export const STYLE_SASH = 1;
/** `flags`: painted shutters either side of each window. @see STYLE_FLOATS */
export const STYLE_SHUTTERS = 2;
/** `flags`: an overhanging roof above, whose shade darkens the wall's top. @see STYLE_FLOATS */
export const STYLE_EAVES = 4;
/** `flags`: a clapboard wall's foundation band is brick. @see STYLE_FLOATS */
export const STYLE_BRICK_FOUNDATION = 8;
/**
 * `flags`: a commercial building's — #1590: taller windows on its walls, and on
 * its door's face a shop's glazed door in a recess. @see STYLE_FLOATS
 */
export const STYLE_COMMERCIAL = 16;
/**
 * `flags`: a tower's curtain wall — #1636: glazing bands every storey over
 * spandrels, with thin mullions, drawn by the shader in place of windows
 * (`facade.ts` §`CURTAIN_WALL`) on a building of {@link GLAZED_MIN_STOREYS}
 * or more. @see STYLE_FLOATS
 */
export const STYLE_GLAZED = 32;

/** The least storeys a building has whose walls are a curtain wall — #1636: **9**. */
export const GLAZED_MIN_STOREYS = 9;

/**
 * `flags`: a wall under a flat roof's parapet — #1661, where the parapet's
 * drip streaks it (`facade.ts` §`WEATHERING`). A gable end carries no
 * {@link STYLE_EAVES} either, so the want of that flag does not say the roof
 * is flat. Bit **64**: 32 is #1636's. @see STYLE_FLOATS
 */
export const STYLE_FLAT_ROOF = 64;

/**
 * `flags`: a wall under #1590's cornice — #1679, where the cornice's own
 * shadow falls on it (`facade.ts` §`corniceShadeAt`). Set exactly where
 * {@link cornice} is drawn: a building part, or a plan that does without its
 * cornice to fit, carries {@link STYLE_FLAT_ROOF} and not this. Bit **128**:
 * 64 is #1661's. @see STYLE_FLOATS
 */
export const STYLE_CORNICE = 128;

/**
 * `flags`: a terraced building's walls — #1663: one with a party wall
 * (#1635's {@link partyWallsOf}), whose corners are its row's, so no quoin is
 * drawn at any of them (`facade.ts` §`trimPartAt`). Bit **256**: 128 is
 * #1679's. @see STYLE_FLOATS
 */
export const STYLE_TERRACED = 256;

/** What a plan is clad in — #1588. */
export interface FootprintCladding {
  readonly wall: 'clapboard' | 'photograph';
  readonly roof: 'shingle' | 'photograph';
  /** A clapboard course, in metres, seeded in {@link CLAPBOARD_COURSE_METRES}; 0 for none. */
  readonly course: number;
}

/** The roof shapes a plan can have: since #1581 a hip as well as a gable, seeded. */
export type FootprintRoof = 'gable' | 'hip' | 'flat';

/**
 * The shape a plan's pitched roof is built in: `plain`, one of #1785's
 * variants, or since #1790 a mapped `skillion` — one slope, which no
 * archetype chooses ({@link MAPPED_ROOFS}).
 */
export type PlanRoofVariant = RoofVariant | 'skillion';

/**
 * How each mapped `roof:shape` is drawn — #1790, the table posted on #1557 on
 * 2026-10-24 with #1785's variants: its {@link FootprintRoof} and the shape
 * its pitched roof is built in. `pyramidal` is the hip, which over a square is
 * a pyramid, and `mansard` the hip too. Every variant and the skillion has a
 * gable end, so is a `gable`.
 */
export const MAPPED_ROOFS: Readonly<
  Record<RoofShape, { readonly roof: FootprintRoof; readonly variant: PlanRoofVariant }>
> = {
  flat: { roof: 'flat', variant: 'plain' },
  gabled: { roof: 'gable', variant: 'plain' },
  hipped: { roof: 'hip', variant: 'plain' },
  pyramidal: { roof: 'hip', variant: 'plain' },
  skillion: { roof: 'gable', variant: 'skillion' },
  'half-hipped': { roof: 'gable', variant: 'half-hipped' },
  gambrel: { roof: 'gable', variant: 'gambrel' },
  saltbox: { roof: 'gable', variant: 'saltbox' },
  side_hipped: { roof: 'gable', variant: 'side-hipped' },
  mansard: { roof: 'hip', variant: 'plain' },
};

/**
 * A mapped skillion's pitch, degrees: **14** — #1790, the lean-to of
 * `porch.ts`, scaled to the footprint: its shed roof's pitch.
 */
export const SKILLION_PITCH_DEGREES: number = FRONT_PORCH.pitchDegrees.shed;

/**
 * The pitched roofs whose ridge a mapped `roof:orientation` or
 * `roof:direction` may turn — #1790: those whose ridge runs from gable end to
 * gable end. A hip's, a half-hip's and a side-hipped roof's ends are hips,
 * which a ridge across the long side would not keep at the slopes' pitch.
 */
const TURNABLE: ReadonlySet<PlanRoofVariant> = new Set(['plain', 'skillion', 'gambrel', 'saltbox']);

/**
 * What a plan is painted — #1581: an entry of each of `building-paint.ts`'
 * lists, its wall surface's, its roof surface's, the trim's and the door's.
 * Seeded from the footprint, and never the same as a neighbour's
 * ({@link PAINT_NEIGHBOUR_METRES}).
 */
export interface FootprintPaint {
  readonly wall: number;
  readonly roof: number;
  readonly trim: number;
  readonly door: number;
}

/** One mapped building, planned. */
export interface FootprintPlan {
  /** The footprint's centroid, in local metres: what #1549's index is keyed by. */
  readonly centroid: { readonly x: number; readonly z: number };
  /**
   * The outer ring as drawn — simplified by rule 6 — in local metres, `x, z`
   * pairs. #1549's clearing reads it (no tree, shrub or rock stands inside it
   * or within #1534's margin of it, `mapped-buildings.ts`), and #1550's
   * procedural lots keep clear of it (`settlements.ts` §`footprintIndexOf`).
   */
  readonly footprint: Ring;
  /** Metres, local: the plinth's foot — or, for a part on a `min_height`, its base. */
  readonly base: number;
  /**
   * Metres, local: the ground it stands on or over — {@link base}, but for a
   * part on a `min_height`, whose base is in the air: the lowest drawn ground
   * under it, or under the raised part it stands on (#4861). #4643 counts a
   * building's height from it (`skyline.ts`).
   */
  readonly ground: number;
  /**
   * #4861: on a part on a `min_height`, the {@link own} of the plan that holds
   * it, which it is never drawn without (`mapped-buildings.ts`
   * §`mappedBuildingsOf`).
   */
  readonly on?: number;
  /** A number of its own, on a plan that holds another: not its index, since plans are filtered. */
  readonly own?: number;
  /**
   * #4829: on a free ride, the number this building has in every plan of the
   * ride, by which its shape in the distance is found (`far-town.ts`); absent
   * on a route. As {@link footprintPlans} hands it back, asked for with
   * {@link FootprintPlanOptions.placed}, it is its footprint's place in the
   * corridor's buildings, which `open-world/far-plans.ts` numbers.
   */
  readonly place?: number;
  readonly storeys: number;
  /** Metres, local: where the walls end and the roof starts. #1657's ground blob is cast from it. */
  readonly eaves: number;
  readonly roof: FootprintRoof;
  /**
   * #1785: the shape its pitched roof is built in — `plain`, the gable or hip
   * `roof` names, or a variant ({@link variantRoof}), whose `roof` is `gable`
   * since each has a gable end. `plain` on a flat roof, and with
   * `levers=-roof-variants`. Since #1790 a mapped `skillion` too.
   */
  readonly roofVariant: PlanRoofVariant;
  /**
   * A pitched roof's pitch, degrees, seeded ({@link ROOF_PITCHES_DEGREES}); 0 on a flat one.
   * A saltbox's back slope is at it; a gambrel's two pitches are {@link GAMBREL}'s own.
   */
  readonly pitchDegrees: number;
  readonly surfaces: { readonly wall: StructureSurface; readonly roof: StructureSurface };
  /** What it is clad in — #1588. A clapboard house wears `render`, a shingled roof `slate`. */
  readonly cladding: FootprintCladding;
  /** What it is painted — #1581. */
  readonly paint: FootprintPaint;
  /** Whether it has a garage on its front — #1588. */
  readonly garage: boolean;
  /**
   * The garage's driveway, from the garage to the road's edge, as `x, z`
   * pairs round it in local metres; empty without a garage — #1588. Cleared of
   * trees and lots, as the footprint is.
   */
  readonly driveway: Ring;
  /**
   * The paved apron before its shop front, from the wall to the kerb, as `x,
   * z` pairs round it in local metres; empty where it has none — #2848
   * (`shop-aprons.ts`). Cleared of trees and lots, as a driveway is.
   */
  readonly apron: Ring;
  /** How many dormers its roof has — #1588. */
  readonly dormers: number;
  /** Whether it has a shop front and a sign band, an awning, and a cornice — #1590. */
  readonly shop: { readonly front: boolean; readonly awning: boolean; readonly cornice: boolean };
  /** Whether it has a front porch — #1589. */
  readonly porch: boolean;
  /**
   * Whether it has a steeple — #2021: a mapped place of worship's square tower
   * and spire, in its `wall` and `roof` triangles ({@link STEEPLE}).
   */
  readonly steeple: boolean;
  /**
   * Where a parcel is left at its front door — #1808: a house's
   * {@link FrontStep}, at the foot of its front porch's steps where it has a
   * porch and on its doorstep where it has none. `undefined` for every plan
   * that is not a house with a front door: a part, a shop, a building with no
   * use but a home's, one with no wall facing the road.
   *
   * ⚠️ It is the EXTRUSION's front step. A plan with a {@link model} is drawn
   * as that model wherever the model is drawn, and the model's door is not on
   * this point nor has it this porch: `delivery/targets.ts` never picks one.
   */
  readonly frontStep: FrontStep | undefined;
  /**
   * How built-up the stretch of route it stands beside is — #1633
   * (`urban-class.ts`), read at the route distance its centroid is nearest;
   * `unknown` where the press had no map, or no class, there. What #1634–#1637
   * style a footprint by: since #1634 an untagged footprint's storeys
   * ({@link untaggedStoreys}).
   */
  readonly urban: UrbanClass;
  /**
   * What its mapped `building_type` or `landmark` draws it as — #1791
   * (`building-types.ts`), `residential` resolved — or, since #2023, what an
   * untagged footprint was inferred to be ({@link inferred}); `undefined`
   * where it is neither, or with `levers=-building-type`.
   */
  readonly family: Exclude<BuildingFamily, 'residential'> | undefined;
  /** #2023: whether {@link family} was inferred ({@link footprintKindOf}) rather than mapped. */
  readonly inferred: boolean;
  /**
   * The US house it is — #1782 (`house-archetypes.ts`), which set its roof,
   * porch, shutters, dormers, garage and cladding together; `unknown` where
   * none fits, or with `levers=-house-archetypes`, and planned as before.
   */
  readonly archetype: PlanHouseArchetype;
  /**
   * The commercial or multi-family building it is — #1783
   * (`building-archetypes.ts`): a main-street block, a strip front or a garden
   * apartment, which set its cladding, roof, ground floor and upper windows
   * together; `unknown` where none fits, or with `levers=-commercial-archetypes`,
   * and planned as before.
   */
  readonly buildingArchetype: PlanBuildingArchetype;
  /**
   * The house model it is drawn as at the near level, where one fits — #1585
   * (`house-models.ts`); `undefined` for every other plan, which keeps its
   * extrusion. A modelled plan keeps its extrusion too: it is its far level,
   * and what is drawn where the models are not loaded.
   */
  readonly model: HousePlacement | undefined;
  /**
   * The facade pieces it is wrapped in at the near level — #3334
   * (`facade-kit.ts`): a shop, a retail strip, an office or a townhouse
   * beside a town's or a city centre's street; `undefined` for every other
   * plan, and with `levers=-facade-kit`. A wrapped plan keeps its extrusion
   * as a modelled one does: it is its far level, and what is drawn where the
   * kit is not loaded. Never both this and a {@link model}.
   */
  readonly kit: KitWrap | undefined;
  /** `instance-tint.ts`' seeded tint, packed, keyed by the centroid (#621). */
  readonly tint: number;
  /**
   * Each role's triangles, {@link FOOTPRINT_VERTEX_FLOATS} floats a vertex in
   * local metres, wound counter-clockwise seen from the side the normal faces.
   * ⚠️ Since #1589 the {@link PORCH_ROLES}' are written the first time any of
   * them is read, and kept: the same triangles every read.
   */
  readonly triangles: Readonly<Record<FootprintRole, Float32Array>>;
  /** ≤ {@link FOOTPRINT_MAX_TRIANGLES}. */
  readonly triangleCount: number;
  /**
   * #1549's far level: its walls, roof and spire, ≤ {@link FOOTPRINT_MAX_FAR_TRIANGLES}
   * but the spire, and since #2761 its plinth beside them.
   */
  readonly farTriangleCount: number;
}

/**
 * A house's front step — #1808, the mapped house's counterpart of a village
 * plot's `doorstep` anchor (`decorations.ts` §`DecorationAnchor`): a point in
 * local metres and a yaw toward the road. Planned with the rest of the house,
 * from the front wall its door is drawn on, so it is where the drawn door is.
 */
export interface FrontStep {
  /** `porch-step` at the foot of a front porch's steps; `doorstep` before a door with none. */
  readonly kind: Extract<AnchorKind, 'doorstep' | 'porch-step'>;
  readonly x: number;
  /** The height it stands at: the door's floor, or the ground at the porch steps' foot. */
  readonly y: number;
  readonly z: number;
  /** Yaw, radians: three's, so an item's own `+z` faces out from the wall, to the road. */
  readonly yaw: number;
}

/** How far out from its wall a doorstep stands with no porch: **0.5 m**, on the ground before the door. */
export const DOORSTEP_OUT_METRES = 0.5;

/** A storey, in metres: **3.0** (P-10, the owner's ruling of 2026-10-21). */
export const STOREY_METRES = 3;

/**
 * One bay of the facade texture, in metres: **3.6** — one repeat across.
 * Written as a fraction because `3.6` is also the m/s-to-km/h factor that
 * `units/no-inline-units.ts` keeps out of the client, and this is a length.
 */
export const BAY_METRES = 36 / 10;

/**
 * The storeys a building with no mapped height has: **2** — and, since #1634,
 * only where the press had no urban class for it (`unknown`); elsewhere
 * {@link untaggedStoreys} chooses.
 */
export const DEFAULT_STOREYS = 2;

/** The most outer vertices a planned footprint keeps: **48**. */
export const FOOTPRINT_MAX_VERTICES = 48;

/** `simplifyRing`'s tolerance before it is raised to fit: **0.5 m**. */
export const FOOTPRINT_SIMPLIFY_METRES = 0.5;

/** Below this many square metres a footprint is `too-small`: **12**. */
export const FOOTPRINT_MIN_AREA = 12;

/**
 * Above this many square metres it is `too-large`: **100 000** — a 316 m
 * square, the size of a regional mall or a distribution warehouse. It was
 * 20 000 until #2662, which found malls and big warehouses missing.
 *
 * ⚠️ **Not a triangle lever**: a plan's triangles are bounded by its outer
 * vertices ({@link FOOTPRINT_MAX_VERTICES}) and {@link FOOTPRINT_MAX_TRIANGLES},
 * whatever its area, and the frame's by `realistic-budget.ts`
 * §`REALISTIC_STRUCTURE_ITEMS` (36), nearest first. A big footprint takes one
 * of those slots as a small one does. What still drops one is a road through it
 * (rule 4) or more than {@link FOOTPRINT_MAX_GROUND_RANGE_METRES} of ground
 * under it, which most of that size on a hillside have.
 */
export const FOOTPRINT_MAX_AREA = 100_000;

/** The most the drawn ground may vary under a footprint: **2.5 m**. */
export const FOOTPRINT_MAX_GROUND_RANGE_METRES = 2.5;

/**
 * How far the ground may fall under a tower, as a share of its mapped height:
 * **a tenth** — #4870, so a building of 25 m and less keeps the house's rule.
 * A tower's foot is wide, so on a gentle slope it went over the 2.5 m a house
 * may stand on, and a city's skyline had gaps where its tallest buildings are:
 * 428 of them over 30 m high on the densest built-in route, 317 of which this
 * lets stand.
 */
const TOWER_GROUND_RANGE_SHARE = 0.1;

/** How often the ground along a tower's outline is read for its foot, metres. */
const TOWER_GROUND_STEP_METRES = 4;

/**
 * About how many places it is read at, at the most: **128**. An outline is a
 * tile's, and one kilometres long held the plan up for 88 ms in one step.
 */
const TOWER_GROUND_READS = 128;

/**
 * How far the ground may fall under `building`, metres — rule 4. By its height
 * only where the map gives one. A place of worship's is its spire's, over a
 * nave of a house's height, so it keeps the house's.
 */
function groundRangeOf(building: BuildingFeature, mapped: boolean): number {
  if (isWorship(building.buildingType, building.landmark)) return FOOTPRINT_MAX_GROUND_RANGE_METRES;
  const levels = mapped ? (levelsOf(building.levels) ?? 0) : 0;
  const height = building.heightMetres ?? levels * STOREY_METRES;
  return Math.max(FOOTPRINT_MAX_GROUND_RANGE_METRES, height * TOWER_GROUND_RANGE_SHARE);
}

/** The most triangles a plan is: `realistic-budget.ts` §`REALISTIC_TRIANGLES.structure`, **640**. */
export const FOOTPRINT_MAX_TRIANGLES = REALISTIC_TRIANGLES.structure;

/**
 * The most triangles a plan's walls and roof are, which its far level draws:
 * **200**.
 *
 * ⚠️ **Since #2761 the far level also draws the plinth**, two triangles a
 * ring edge, so a far house on falling ground stands in it
 * (`mapped-buildings.ts` §`FAR_ROLES`); `farTriangleCount` counts it, and
 * #1549's selection spends that. This cap still holds the walls and roof
 * alone, so no plan's shape changed for it.
 */
export const FOOTPRINT_MAX_FAR_TRIANGLES = 200;

/** A flat roof's parapet, above the eaves: **0.5 m**. */
export const PARAPET_METRES = 0.5;

/** A gable only on a footprint of at most this many square metres: **300**. */
export const FOOTPRINT_GABLE_MAX_AREA = 300;

/** A gable only on a footprint at least this much of its minimum-area rectangle: **0.85**. */
export const FOOTPRINT_GABLE_MIN_RECTANGULARITY = 0.85;

/** A gable only under eaves at most this high: **12 m**. */
export const FOOTPRINT_GABLE_MAX_EAVES_METRES = 12;

/** The urban classes whose footprints are terraced where they share a wall — #1635. */
export const TERRACE_CLASSES: ReadonlySet<UrbanClass> = new Set(['town', 'city-centre']);

/** Two edges are one party wall within this perpendicular offset: **0.5 m** (#1635). */
export const PARTY_WALL_OFFSET_METRES = 0.5;

/** …and within this angle of each other: **5°** (#1635). */
export const PARTY_WALL_ANGLE_DEGREES = 5;

/** …where they overlap along their length by at least: **2 m** (#1635). */
export const PARTY_WALL_MIN_OVERLAP_METRES = 2;

/**
 * Two terraced buildings are the same height within: **0.5 m** (#1635), and
 * then their party wall is drawn by neither.
 */
export const PARTY_WALL_SAME_HEIGHT_METRES = 0.5;

/**
 * A pitched roof's pitch, seeded — #1581: **25° to 45°** in fives, round
 * #1540's 35°, which is near `buildings.ts`' houses. A low-pitched bungalow
 * and a steep cottage, where #1549 drew every roof alike.
 */
export const ROOF_PITCHES_DEGREES: readonly number[] = [25, 30, 35, 40, 45];

/** The share of pitched roofs that are hipped rather than gabled: **0.35** (#1581). */
export const HIP_SHARE = 0.35;

/** How far the eaves overhang the walls, across a slope: **0.4 m** (#1581). */
export const EAVES_OVERHANG_METRES = 0.4;

/** How far a gable's verges overhang its ends: **0.25 m** (#1581). */
export const VERGE_OVERHANG_METRES = 0.25;

/** How thick a pitched roof is drawn at its edges — its fascia: **0.15 m** (#1581). */
export const ROOF_THICKNESS_METRES = 0.15;

/** The share of pitched houses with a chimney: **0.7** (#1581). */
export const CHIMNEY_SHARE = 0.7;

/** A chimney's breadth along the ridge, its depth across it, and its height above the ridge (#1581). */
export const CHIMNEY = { along: 0.6, across: 0.9, above: 0.9 } as const;

/**
 * A place of worship's steeple — #2021, the owner's ruling of 2026-11-02
 * ("Add a steeple"): a square tower `share` of the footprint's width a side,
 * from `least` to `most` metres, standing `above` metres over the roof, under
 * a pyramidal spire `spire` times its side high, on a footprint long enough
 * for a nave of `nave` tower sides behind it. It stands at the end of the
 * long axis away from the front door (the owner's ruling of 2026-11-03), so
 * the church's own door stays on its wall, `proud` metres out past the end
 * wall so the two never share a plane and the roof's eaves
 * ({@link EAVES_OVERHANG_METRES}) end inside the tower rather than through its
 * face, and steps `step` metres inward until it stands on the footprint (its
 * inner corners `seat` metres inside the wall); where the
 * door's middle is within `tell` metres of the axis's middle, or there is no
 * door, the end is seeded.
 *
 * Since #2100 (the owner's frames of 2026-11-03 on #2087: the tower seemed to
 * sit on the roof, the spire looked unfinished): `above` is 6 m, where it was
 * 4, so more of the tower shows over the nave; a belfry's `band`, `height`
 * deep and `proud` of the tower, rings its top under the spire; and the
 * spire's faces are shaded as a slope at `lit` degrees, rather than as the
 * wall their true 76° makes them, where one face stood in deep shade.
 *
 * The owner's ruling of 2026-11-03 on #2115's frames: the band, 0.4 m of the
 * walls' own cladding, showed only as its shadowed underside, a thin, broken,
 * aliased dark line; and the spire, lit at 45° as the steepest roof, took so
 * much sky it blended into an overcast one. So the band is `height` 0.8 m and
 * painted in the trim's paint, as #1590's cornice is, a solid band against
 * the tower; and `lit` is 60°, steeper than every one of
 * {@link ROOF_PITCHES_DEGREES}, so the spire takes less of the sky than any
 * roof in the town and stays darker than the sky behind it, while its faces
 * still differ by the sun.
 */
export const STEEPLE = {
  share: 0.4,
  least: 3,
  most: 6,
  above: 6,
  band: { height: 0.8, proud: 0.2 },
  lit: 60,
  spire: 2,
  nave: 2,
  proud: EAVES_OVERHANG_METRES + 0.1,
  seat: 0.15,
  step: 1,
  tell: 1,
} as const;

/** The share of houses whose front door has a canopy over it: **0.55** (#1581). */
export const PORCH_SHARE = 0.55;

/** The share of those canopies that stand on two posts — a porch — rather than on brackets. */
export const PORCH_POSTS_SHARE = 0.5;

/** A door canopy: its width, how far it stands out from the wall, and its thickness (#1581). */
export const PORCH = { width: 2, depth: 1, thickness: 0.15, post: 0.12 } as const;

/** How wide a front door's painted surround is, either side and over it: **0.15 m** (#1581). */
export const DOOR_SURROUND_METRES = 0.15;

/** The shortest wall that has a window in it: **2 m**; below it a wall is blank (#1581). */
export const WINDOW_MIN_WALL_METRES = 2;

/**
 * How near two plans' centroids are for them to be neighbours that may not be
 * painted alike: **30 m** (#1581), a house and the two or three either side
 * of it and across a lane.
 */
export const PAINT_NEIGHBOUR_METRES = 30;

/** Over this many storeys a building wears `concrete`: **5** (#1548, was `stone`). */
export const TOWER_STOREYS = 5;

/** The share of residential buildings in `brick` rather than `render`: **0.6**. */
export const BRICK_SHARE = 0.6;

/**
 * The share of residential houses clad in clapboard — #1588: **0.7**, the
 * default; the rest are #1540's brick and render. `building-paint.ts`'
 * own, which a lot reads too.
 */
export { SIDING_SHARE, SHINGLE_SHARE } from './building-paint';

/**
 * The surface a clapboard house wears — #1588: `render`, whose photograph the
 * shader paints over, so its eight house paints are the siding's and no
 * surface — no draw call — is added.
 */
export const SIDING_SURFACE: StructureSurface = 'render';

/** A clapboard course, seeded per house between these, in metres: **0.10 to 0.15** (#1588). */
export const CLAPBOARD_COURSE_METRES = { least: 0.1, most: 0.15 } as const;

/** The surface a shingled roof wears — #1588: `slate`, whose photograph the shader paints over. */
export const SHINGLE_SURFACE: StructureSurface = 'slate';

/** A shingle course's exposure, in metres: **0.14**, a standard strip's 5⅝ inches (#1588). */
export const SHINGLE_COURSE_METRES = 0.14;

/** The share of US houses with shutters at their windows — #1588: **0.4**. */
export const SHUTTER_SHARE = 0.4;

/** The share of single-storey houses with a picture window beside the front door — #1588: **0.5**. */
export const PICTURE_SHARE = 0.5;

/** The share of clapboard houses on a brick foundation rather than block — #1588: **0.3**. */
export const BRICK_FOUNDATION_SHARE = 0.3;

/** The share of wide residential fronts with a garage — #1588: **0.6**. */
export const GARAGE_SHARE = 0.6;

/** The fewest bays a front has for a garage to take one of them, the door another: **3** (#1588). */
export const GARAGE_MIN_BAYS = 3;

/**
 * A garage door — #1588: its leaf's height (**2.13 m**, seven feet), how high
 * above the floor its face reaches — over the ground storey's window in its
 * bay, which it covers — and its painted surround's width.
 */
export const GARAGE = { leaf: 2.13, reach: 2.5, surround: 0.12 } as const;

/**
 * A driveway — #1588: how far above the drawn ground it is laid (**5 cm**),
 * the longest piece it is laid in before it is bent to the ground again, how
 * much narrower than its garage's bay it is either side, the longest it may
 * be, and how far short of the carriageway's edge it stops.
 */
export const DRIVEWAY = { lift: 0.05, piece: 2, inset: 0.15, longest: 40, short: 0.1 } as const;

/** A gutter under a pitched roof's eaves — #1588: its width, its depth, and its top under the roof's edge. */
export const GUTTER = { width: 0.12, depth: 0.12, below: 0.03 } as const;

/** A downpipe — #1588: its breadth, and its middle's distance from the wall's corner. */
export const DOWNPIPE = { size: 0.08, fromCorner: 0.15 } as const;

/**
 * A gambrel — #1785: its lower slopes' pitch, its upper slopes', and the share
 * of the half-width, from the wall in, that a lower slope spans before its
 * knee. The lower is the steeper, as on a barn. A sketch, tuned on the look pair.
 */
export const GAMBREL = { lowerDegrees: 60, upperDegrees: 25, lowerShare: 0.4 } as const;

/**
 * A half-hipped gable — #1785: the share of the half-width, from the ridge
 * out, that the small hip clipping each gable's top spans. Its hip is at the
 * roof's own pitch, so the slopes are the gable's.
 */
export const HALF_HIP = { share: 0.4 } as const;

/**
 * A saltbox — #1785: how far toward the front its ridge stands, as a share of
 * the half-width. Its back slope is at the plan's pitch and runs the long way
 * down; its front, shorter, is steeper. Both eaves stay at the mapped height,
 * and both eave lines level: the front's overhang is the shorter.
 */
export const SALTBOX = { offset: 0.35 } as const;

/** A dormer only on a roof at least this steep: **40°** (#1588). */
export const DORMER_MIN_PITCH_DEGREES = 40;

/** The share of steep residential roofs with dormers: **0.8** (#1588). */
export const DORMER_SHARE = 0.8;

/**
 * A gabled dormer — #1588: its width, its front wall's height, how far inside
 * the wall's line its front stands, and the least its ridge is under the
 * roof's.
 */
export const DORMER = { width: 1.5, front: 1.5, setBack: 0.5, belowRidge: 0.25 } as const;

/**
 * How far along the ridge from its middle a roof reaches — the ridge's half,
 * and no more than the walls' — for one dormer in the middle, clear of a
 * chimney at 0.7 of it: **1.8 m**; and for two either side of the middle at
 * 0.35 of it, twice that (#1588).
 */
export const DORMER_ONE_REACH_METRES = 1.8;
export const DORMER_TWO_REACH_METRES = 2 * DORMER_ONE_REACH_METRES;

/**
 * The least pitch each kind of dormer stands on — #1786: the gabled dormer
 * keeps #1588's {@link DORMER_MIN_PITCH_DEGREES}; a hipped one stands on a
 * Foursquare's 30°, and a shed one on a bungalow's 25°.
 */
export const DORMER_KIND_MIN_PITCH_DEGREES: Readonly<Record<DormerKind, number>> = {
  gabled: DORMER_MIN_PITCH_DEGREES,
  hipped: 30,
  shed: 25,
};

/**
 * A hipped dormer — #1786: #1588's {@link DORMER} in its width, its set-back
 * and its clearance under the ridge, but a lower front (**1.3 m**), so that it
 * stands under a 30° roof; its roof at the roof's pitch, hipped at its front.
 */
export const HIPPED_DORMER = { front: 1.3 } as const;

/**
 * A shed dormer — #1786: its widest (**3 m**); the least height of its front
 * that holds `facade.ts` §`DORMER_SASH` (**0.9 m**), and where a front would be
 * lower it is not built; how much lower than the roof's its roof's pitch is
 * (**15°**); how far inside the wall's line its front stands (none: on it);
 * and how far along the ridge it keeps from a chimney (**0.1 m**).
 */
export const SHED_DORMER = {
  width: 3,
  leastFront: 0.9,
  lessDegrees: 15,
  setBack: 0,
  clear: 0.1,
} as const;

/** The shortest front wall that has a shop front — #1590: **4 m**; a shorter one keeps its door alone. */
export const SHOP_FRONT_MIN_WALL_METRES = 4;

/**
 * A shop front's place on its wall — #1590: how far in from either end it
 * stops (`inset`, a pilaster's width of wall), how high it reaches above the
 * floor (`height`) and the least it may (`least`), and how far proud of the
 * wall it stands — under the door's 2 cm, so the door is in front of it.
 */
export const SHOP_FRONT_PLACE = { inset: 0.3, height: 2.7, least: 2.4, proud: 0.01 } as const;

/**
 * The least a strip front is lowered to for its sign band (#1783): above the door's
 * surround ({@link DOOR_FACE}, 2.15 m), so an untagged one-storey store (3.0 m of wall)
 * still carries both.
 */
const SIGNED_FRONT_LEAST = 2.2;

/** A sign band — #1590: its gap over the shop front, its height, and how proud it stands. */
export const SIGN_BAND = { gap: 0.05, height: 0.6, proud: 0.03 } as const;

/**
 * An awning — #1590: the share of shop fronts with one, its depth out from the
 * wall, seeded, and the least it is shortened to before it is dropped, how far
 * its outer edge drops below where it meets the wall, its valance's depth,
 * and how far it stops short of the shop front's ends.
 */
export const AWNING = {
  share: 0.5,
  depth: { least: 1, most: 1.4 },
  leastDepth: 0.7,
  drop: 0.45,
  valance: 0.22,
  inset: 0.1,
} as const;

/** The share of awnings that are striped — #1590; the rest are plain. */
export const AWNING_STRIPED_SHARE = 0.5;

/**
 * A fuel station's canopy — #2975. Of 161 footprints the map's fuel POIs
 * matched on 2026-11-21 (`basemap-us-oyl-20261031`, ten US cities), almost
 * every one carried no building type — OSM's `building=roof`, which the
 * profile does not keep — at 50 to 1 500 m² and, where mapped, 5 to 7 m tall:
 * the forecourt's canopy, not its kiosk, whose own footprint beside it is
 * typed `retail` or `commercial`. So an untyped footprint a fuel POI is
 * matched to, of at most `maxArea` m², is drawn as an open canopy: no walls,
 * a slab over its own outline `thickness` deep — its top at its mapped
 * height, held between `top.least` and `top.most` over the floor, or with
 * none at `clearance` and `thickness` over it, as a US forecourt's 14 to 16 ft
 * is — on columns `post` square, one at each pump island
 * ({@link FUEL_ISLAND}), down to the drawn ground.
 *
 * ⚠️ **White, with a band of colour** — the owner's hold of PR #2996 on
 * 2026-11-21: a slab in a seeded trim paint (bottle green, navy, grey) on
 * four corner posts over grass read as a carport. `paint` is what every
 * canopy wears, which `paintTown` does not move: `wall` and `trim` the white
 * entries of `building-paint.ts` §`WALL_PAINTS.render` and §`TRIM_PAINTS`,
 * and `bands` the entries of §`DOOR_PAINTS` its fascia's band and its pumps
 * are seeded among (red, blue, green, ochre). The band runs round the fascia
 * `band.inset` in from its top and bottom, `band.proud` of it.
 */
export const FUEL_CANOPY = {
  maxArea: 1_500,
  clearance: 4.6,
  thickness: 0.9,
  top: { least: 4.3, most: 9 },
  post: 0.45,
  band: { inset: 0.22, proud: 0.03 },
  paint: { wall: 0, trim: 0, bands: [0, 1, 2, 5] },
} as const;

/**
 * A canopy's pump islands — #2975: one every `spacing` metres of its long
 * side, at most `most`, each a kerb `width` wide and `kerb` high over the
 * forecourt, sunk `sunk` into the drawn ground, across the canopy; and on it
 * a pump either side of the column, `pump.fromColumn` from it or as near the
 * canopy's edge as `inset` allows, never nearer the column than `pump.clear`.
 * A pump is `pump.length` along the island and `pump.width` across it: a body
 * to `pump.body` over the kerb and a head, `pump.headInset` narrower all
 * round, to `pump.head` — a US dispenser's 7 ft. The kerb runs `end` past
 * each pump.
 */
export const FUEL_ISLAND = {
  spacing: 8,
  most: 4,
  width: 1.2,
  kerb: 0.15,
  sunk: 0.1,
  inset: 1,
  end: 0.5,
  pump: {
    length: 1.1,
    width: 0.55,
    body: 1.45,
    head: 2.1,
    headInset: 0.05,
    fromColumn: 1.7,
    clear: 0.15,
  },
} as const;

/**
 * A canopy's forecourt — #2975: concrete (`CLAD_PAVING`) `lift` over the
 * drawn ground, `margin` round the canopy's rectangle and out to `short` of
 * the carriageway's edge where that is within `reach`; laid in pieces of
 * `piece` metres, each corner on the ground beneath it, and in at most
 * `most` triangles (larger pieces on a larger forecourt).
 */
export const FUEL_FORECOURT = {
  margin: 3,
  reach: 30,
  short: 0.1,
  lift: 0.05,
  piece: 4,
  most: 160,
} as const;

/**
 * A commercial roof's cornice — #1590: how far it projects past the parapet,
 * how deep its band is down from the parapet's top, and how far it caps it.
 */
export const CORNICE = { projection: 0.25, depth: 0.3, cap: 0.02 } as const;

/** How far a door stands proud of its wall: **2 cm**, so it never fights the facade's depth. */
const DOOR_PROUD_METRES = 0.02;

/** A door with its surround: what {@link door} draws, and the shader's `[0, 1]` across it. */
export const DOOR_FACE = {
  width: DOOR.width + 2 * DOOR_SURROUND_METRES,
  height: DOOR.height + DOOR_SURROUND_METRES,
} as const;

/**
 * What a footprint's land is used for, as its surfaces and its roof read it.
 * `civic` since #1791: only a mapped building type is (`building-types.ts`),
 * never the land under it.
 */
export type FootprintUse = 'residential' | 'commercial' | 'industrial' | 'farmland' | 'civic';

/** The kinds that are industrial — #1540's table: industrial and railway, and military land. */
const INDUSTRIAL_KINDS = new Set(['industrial', 'railway', 'military']);

/** The kinds that are residential; every other built-up kind is commercial. */
const RESIDENTIAL_KINDS = new Set(['residential']);

/**
 * What the land under a footprint is used for. Farmland by class; built-up by
 * its `kind` — residential land residential, industrial, railway and military
 * land industrial, and every other built-up kind (commercial, a school, a
 * hospital) commercial. #1946: the archive emits no `neighbourhood` or `retail`
 * (#1630, spike 0031), so neither is named. ⚠️ A footprint on land the map classes as
 * neither — `other`, `bare` (an aerodrome, say), or `unknown` where no tile was read — is residential:
 * most buildings are houses, and a mapped house on unmapped land is still one.
 */
export function footprintUse(landClass: LandClass, kind: string | undefined): FootprintUse {
  if (landClass === 'farmland') return 'farmland';
  if (landClass !== 'built-up' || kind === undefined) return 'residential';
  if (RESIDENTIAL_KINDS.has(kind)) return 'residential';
  if (INDUSTRIAL_KINDS.has(kind)) return 'industrial';
  return 'commercial';
}

/** #2023: an untagged footprint under this is inferred a shed, m² — **20**, spike 0033's (12 to 20). */
export const INFERRED_SHED_MAX_AREA = 20;

/** #2023: an untagged footprint under this may be inferred a garage, m² — **75**, spike 0033's (20 to 75). */
export const INFERRED_GARAGE_MAX_AREA = 75;

/** #2023: a garage's longest minimum-area rectangle, long side over short — **1.75**, spike 0033's. */
export const INFERRED_GARAGE_MAX_ASPECT = 1.75;

/** #2023: a garage's least area over its minimum-area rectangle's — **0.9**, spike 0033's. */
export const INFERRED_GARAGE_MIN_RECTANGULARITY = 0.9;

/** #2023: how near a house-sized footprint's outline must come to a garage's, metres — **40**. */
export const INFERRED_GARAGE_HOME_METRES = 40;

/** #2023: a house-sized footprint's area, m² — **60 to 400**, spike 0033's. */
export const HOUSE_SIZED_AREA: readonly [least: number, most: number] = [60, 400];

/**
 * #2023: the farthest a setback is searched, metres — **150**, spike 0033's.
 * A footprint with no street within it reads as standing this far back.
 */
export const SETBACK_SEARCH_METRES = 150;

/** #2024: an untagged footprint of at least this may be inferred a barn, m² — **100**. */
export const INFERRED_BARN_MIN_AREA = 100;

/** #2024: a barn's least area over its minimum-area rectangle's — **0.9**, spike 0033's. */
export const INFERRED_BARN_MIN_RECTANGULARITY = 0.9;

/** #2024: how near a house-sized footprint's outline must come to a barn's, metres — **80**, spike 0033's. */
export const INFERRED_BARN_HOME_METRES = 80;

/**
 * #2024: the least a barn stands back from the street, metres — **40**, the
 * owner's ruling of 2026-11-02 in place of "on farmland": only 3 % of a farm
 * line's footprints stand on land classed farmland (spike 0033).
 */
export const INFERRED_BARN_MIN_SETBACK_METRES = 40;

/**
 * #2024: an inferred barn over this is a metal pole building, m² — **250**,
 * between a 40 by 60 ft pole building (223 m²) and a 40 by 80 ft one (297 m²).
 */
export const POLE_BUILDING_MIN_AREA = 250;

/**
 * #2026: an untagged footprint of at least this may be inferred commercial,
 * m² — **1 000**, the owner's ruling of 2026-11-02 (spike 0033: at 300 m²,
 * 104 of 148 mapped footprints that passed were houses; at 1 000, none).
 */
export const INFERRED_COMMERCIAL_MIN_AREA = 1_000;

/** #2026: how near a main street a commercial footprint's outline must come, metres — **50**. */
export const INFERRED_COMMERCIAL_STREET_METRES = 50;

/** #2026: the stretches a commercial footprint is inferred on: a `village` or a `town`. */
export const INFERRED_COMMERCIAL_CLASSES: ReadonlySet<UrbanClass> = new Set(['village', 'town']);

/** #2026: the `kind_detail`s of a `major_road` that make it a main street: primary, secondary, tertiary. */
export const MAIN_STREET_DETAILS: ReadonlySet<string> = new Set([
  'primary',
  'secondary',
  'tertiary',
]);

/**
 * What the inference rules read of an untagged footprint — #2023, spike 0033.
 * The two methods are asked only where a rule needs them, so a footprint no
 * rule could call is never measured against the streets.
 */
export interface UntaggedCues {
  /** Its mapped area, m². */
  readonly area: number;
  /** Its minimum-area rectangle's long side over its short. */
  readonly aspect: number;
  /** Its area over its minimum-area rectangle's. */
  readonly rectangularity: number;
  /** #2024: how built-up the stretch of route it stands beside is (`urban-class.ts`). */
  readonly urban: UrbanClass;
  /**
   * How far its outline stands from the nearest ground street that is neither
   * a service road nor a highway, metres, at most {@link SETBACK_SEARCH_METRES}.
   * A service road is left out because it is mostly the footprint's own drive.
   */
  setback(): number;
  /**
   * The {@link setback} of the nearest house-sized footprint whose outline
   * comes within `metres` of this one's: untagged, or mapped as a home, of
   * {@link HOUSE_SIZED_AREA}, and kept by the planner — one it drops is not
   * drawn, so it is no neighbour (the owner's ruling of 2026-11-03).
   * `undefined` where there is none.
   */
  homeSetback(metres: number): number | undefined;
  /**
   * #2026: how far its outline stands from the nearest ground main street —
   * a primary, secondary or tertiary road ({@link MAIN_STREET_DETAILS}) —
   * metres, at most {@link SETBACK_SEARCH_METRES}.
   */
  mainStreet(): number;
}

/** Which inference rules run — the planner's levers ({@link FootprintPlanOptions}). */
export interface InferenceRules {
  /** #2023: a garage or a shed. */
  readonly outbuildings: boolean;
  /** #2024: a barn or a pole building. */
  readonly barns: boolean;
  /** #2026: a shop or a commercial building. */
  readonly commercial: boolean;
}

/** What a footprint is drawn as, and whether that was inferred rather than mapped. */
export interface FootprintKind {
  readonly family: BuildingFamily | undefined;
  readonly inferred: boolean;
}

/**
 * A footprint's kind — #2023, the owner's ruling of 2026-11-02 and spike
 * 0033's thresholds. **A mapped family always wins**: `mapped` is returned as
 * it is, never inferred over. Untagged (`mapped` and `cues` absent where the
 * type is not read), the first rule that holds:
 *
 * - **shed**: {@link FOOTPRINT_MIN_AREA} to {@link INFERRED_SHED_MAX_AREA} m², anywhere;
 * - **garage**: up to {@link INFERRED_GARAGE_MAX_AREA} m², an aspect of at most
 *   {@link INFERRED_GARAGE_MAX_ASPECT} and a rectangularity of at least
 *   {@link INFERRED_GARAGE_MIN_RECTANGULARITY}, with a house-sized footprint
 *   within {@link INFERRED_GARAGE_HOME_METRES} m, and set farther back from
 *   the street than that house;
 * - **barn** (#2024): on a `rural` stretch, at least {@link INFERRED_BARN_MIN_AREA}
 *   m² and a rectangularity of {@link INFERRED_BARN_MIN_RECTANGULARITY}, at least
 *   {@link INFERRED_BARN_MIN_SETBACK_METRES} m back from the street, with a
 *   house-sized footprint within {@link INFERRED_BARN_HOME_METRES} m that stands
 *   nearer it — and over {@link POLE_BUILDING_MIN_AREA} m² a **pole building**;
 * - **commercial** (#2026): on a `village` or `town` stretch, at least
 *   {@link INFERRED_COMMERCIAL_MIN_AREA} m², within
 *   {@link INFERRED_COMMERCIAL_STREET_METRES} m of a main street. The issue's
 *   parking half is dropped: no parking polygon reaches the archive's corridor.
 *
 * Otherwise none, and the footprint is planned by today's rule. The inferred
 * family feeds #1791's table (`building-types.ts`) as a mapped one does.
 */
export function footprintKindOf(
  mapped: BuildingFamily | undefined,
  cues: UntaggedCues | undefined,
  rules: InferenceRules,
): FootprintKind {
  if (mapped !== undefined || cues === undefined) return { family: mapped, inferred: false };
  if (rules.outbuildings) {
    if (cues.area >= FOOTPRINT_MIN_AREA && cues.area < INFERRED_SHED_MAX_AREA) {
      return { family: 'shed', inferred: true };
    }
    if (
      cues.area >= INFERRED_SHED_MAX_AREA &&
      cues.area < INFERRED_GARAGE_MAX_AREA &&
      cues.aspect <= INFERRED_GARAGE_MAX_ASPECT &&
      cues.rectangularity >= INFERRED_GARAGE_MIN_RECTANGULARITY
    ) {
      const home = cues.homeSetback(INFERRED_GARAGE_HOME_METRES);
      if (home !== undefined && cues.setback() > home) return { family: 'garage', inferred: true };
    }
  }
  if (
    rules.commercial &&
    INFERRED_COMMERCIAL_CLASSES.has(cues.urban) &&
    cues.area >= INFERRED_COMMERCIAL_MIN_AREA &&
    cues.mainStreet() <= INFERRED_COMMERCIAL_STREET_METRES
  ) {
    return { family: 'commercial', inferred: true };
  }
  if (
    rules.barns &&
    cues.urban === 'rural' &&
    cues.area >= INFERRED_BARN_MIN_AREA &&
    cues.rectangularity >= INFERRED_BARN_MIN_RECTANGULARITY
  ) {
    const setback = cues.setback();
    if (setback >= INFERRED_BARN_MIN_SETBACK_METRES) {
      const home = cues.homeSetback(INFERRED_BARN_HOME_METRES);
      if (home !== undefined && home < setback) {
        return {
          family: cues.area > POLE_BUILDING_MIN_AREA ? 'pole-building' : 'barn',
          inferred: true,
        };
      }
    }
  }
  return { family: undefined, inferred: false };
}

/**
 * A plan's walls' surface — #1540's table with #1548's swap. Over
 * {@link TOWER_STOREYS} `concrete`; residential `brick` or `render` by a
 * seeded {@link BRICK_SHARE}; commercial `render`; industrial `corrugated`;
 * farmland `planks` under a flat roof (a barn) and `brick` under a gable;
 * since #1791 civic `brick` or `render` as residential.
 * `share` is the footprint's seeded draw in `[0, 1)`.
 */
export function wallSurfaceOf(
  use: FootprintUse,
  storeys: number,
  roof: FootprintRoof,
  share: number,
): StructureSurface {
  if (storeys > TOWER_STOREYS) return 'concrete';
  switch (use) {
    case 'residential':
    case 'civic':
      return share < BRICK_SHARE ? 'brick' : 'render';
    case 'commercial':
      return 'render';
    case 'industrial':
      return 'corrugated';
    case 'farmland':
      return roof === 'flat' ? 'planks' : 'brick';
  }
}

/** A plan's roof's surface: `roof-tiles` or `slate` on a gable, by a seeded half; `flat-roof` (#1548) on a flat one. */
export function roofSurfaceOf(roof: FootprintRoof, share: number): StructureSurface {
  if (roof === 'flat') return 'flat-roof';
  return share < 0.5 ? 'roof-tiles' : 'slate';
}

/**
 * The surface a mapped `building:material` puts a plan's walls in — #1792,
 * always one the belt already draws ({@link FOOTPRINT_SURFACES}), so no
 * surface, material or draw call is added. `wood` is clapboard
 * ({@link SIDING_SURFACE}, `CLAD_CLAPBOARD`) and `glass` the curtain wall
 * ({@link STYLE_GLAZED}), so neither is here; `stone` is not read, because
 * none of the belt's surfaces reads as stone.
 */
export const MAPPED_WALL_SURFACES: Readonly<Partial<Record<WallMaterial, StructureSurface>>> = {
  brick: 'brick',
  plaster: 'render',
  concrete: 'concrete',
  metal: 'corrugated',
};

/**
 * The surface a mapped `roof:material` puts a pitched plan's roof in — #1792,
 * on the belt's own surfaces. `asphalt` is shingles ({@link SHINGLE_SURFACE},
 * `CLAD_SHINGLE`), so is not here; a `concrete` roof is not read, and nor is
 * any tag on a flat roof, whose surface is the flat roof's.
 */
export const MAPPED_ROOF_SURFACES: Readonly<Partial<Record<RoofMaterial, StructureSurface>>> = {
  slate: 'slate',
  roof_tiles: 'roof-tiles',
  metal: 'corrugated',
};

/**
 * Every surface a plan can wear — the range of {@link wallSurfaceOf} and
 * {@link roofSurfaceOf}.
 *
 * `three-renderer.ts` §`MappedBuildingBelt` builds one material for each, and
 * `realistic-renderer.test.ts` §"has no surface nothing wears" holds #1548's
 * town surfaces to being among them.
 */
export const FOOTPRINT_SURFACES: readonly StructureSurface[] = [
  'brick',
  'render',
  'concrete',
  'corrugated',
  'planks',
  'roof-tiles',
  'slate',
  'flat-roof',
];

/** The seeded streams a footprint draws from. */
const STREAM_WALL = 0;
const STREAM_ROOF = 1;
// #1581's: the shape's detail and the paint, each its own.
const STREAM_PITCH = 2;
const STREAM_HIP = 3;
const STREAM_CHIMNEY = 4;
const STREAM_PORCH = 5;
const STREAM_POSTS = 6;
const STREAM_PAINT_WALL = 7;
const STREAM_PAINT_ROOF = 8;
const STREAM_PAINT_TRIM = 9;
const STREAM_PAINT_DOOR = 10;
// #1588's, each its own.
const STREAM_SIDING = 11;
const STREAM_SHINGLE = 12;
const STREAM_COURSE = 13;
const STREAM_SHUTTERS = 14;
const STREAM_PICTURE = 15;
const STREAM_FOUNDATION = 16;
const STREAM_GARAGE = 17;
const STREAM_GARAGE_END = 18;
const STREAM_DORMER = 19;
// #1590's, each its own (#1589 holds 20 to 25).
const STREAM_SIGN = 26;
const STREAM_AWNING = 27;
const STREAM_AWNING_PAINT = 28;
const STREAM_AWNING_STRIPES = 29;
const STREAM_AWNING_DEPTH = 30;
// #1589's, each its own.
const STREAM_FRONT_PORCH = 20;
const STREAM_PORCH_WIDTH = 21;
const STREAM_PORCH_DEPTH = 22;
const STREAM_PORCH_POSTS = 23;
const STREAM_PORCH_SIDE = 24;
const STREAM_PORCH_ROOF = 25;
/** #1585: which of the house models that fit a footprint it is drawn as. */
const STREAM_HOUSE_MODEL = 31;
/** #1634: an untagged footprint's storeys. */
const STREAM_STOREYS = 32;
/** #1785: whether an archetype's roof is its variant, and which end a side-hipped roof hips. */
const STREAM_ROOF_VARIANT = 33;
/** #2021: which end a steeple stands at, where the street cannot tell. */
const STREAM_STEEPLE = 34;
/** #3251: whether a footprint beside a village stretch keeps the traditional style. */
const STREAM_HOUSE_STYLE = 35;
/** #3251: whether a contemporary house's roof is flat or low-pitched. */
const STREAM_CONTEMPORARY_ROOF = 36;
/** #3334: what a wrapped building's facade pieces are chosen by. 35 and 36 are #3273's. */
const STREAM_FACADE_KIT = 37;

/** The key under which {@link slotHash} hashes footprints, apart from every other placement. */
const FOOTPRINT_KEY = 0x15_40;

/** A seeded draw in `[0, 1)` for a footprint, keyed by its centroid to the decimetre. */
function footprintShare(seed: number, x: number, z: number, stream: number): number {
  const cell = Math.imul(Math.round(x * 10), 0x9e37_79b1) ^ Math.round(z * 10);
  return uniformFrom(slotHash(seed, cell, FOOTPRINT_KEY), stream);
}

/** The signed area of a ring, positive counter-clockwise in `(x, z)`. */
function signedArea(ring: Ring): number {
  const n = ring.length / 2;
  let twice = 0;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    twice +=
      (ring[j * 2] as number) * (ring[i * 2 + 1] as number) -
      (ring[i * 2] as number) * (ring[j * 2 + 1] as number);
  }
  return twice / 2;
}

/** The area centroid of a ring; its vertices' mean where it has no area. */
function centroidOf(ring: Ring): { readonly x: number; readonly z: number } {
  const n = ring.length / 2;
  let twice = 0;
  let cx = 0;
  let cz = 0;
  let mx = 0;
  let mz = 0;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const xj = ring[j * 2] as number;
    const zj = ring[j * 2 + 1] as number;
    const xi = ring[i * 2] as number;
    const zi = ring[i * 2 + 1] as number;
    const cross = xj * zi - xi * zj;
    twice += cross;
    cx += (xj + xi) * cross;
    cz += (zj + zi) * cross;
    mx += xi;
    mz += zi;
  }
  if (Math.abs(twice) < 1e-9) return { x: mx / n, z: mz / n };
  return { x: cx / (3 * twice), z: cz / (3 * twice) };
}

/** The footprint's area: its outer ring less its holes. */
function footprintArea(rings: readonly Ring[]): number {
  let area = 0;
  rings.forEach((ring, index) => {
    area += index === 0 ? Math.abs(signedArea(ring)) : -Math.abs(signedArea(ring));
  });
  return Math.max(0, area);
}

/** Whether `(x, z)` is inside a ring, by crossings. */
function insideRing(ring: Ring, x: number, z: number): boolean {
  const n = ring.length / 2;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const xi = ring[i * 2] as number;
    const zi = ring[i * 2 + 1] as number;
    const xj = ring[j * 2] as number;
    const zj = ring[j * 2 + 1] as number;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Whether two segments cross or touch. */
function segmentsMeet(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number,
): boolean {
  const side = (px: number, pz: number, qx: number, qz: number, rx: number, rz: number): number =>
    Math.sign((qx - px) * (rz - pz) - (qz - pz) * (rx - px));
  return (
    side(ax, az, bx, bz, cx, cz) * side(ax, az, bx, bz, dx, dz) <= 0 &&
    side(cx, cz, dx, dz, ax, az) * side(cx, cz, dx, dz, bx, bz) <= 0
  );
}

/** The squared distance between two segments. */
function segmentToSegmentSquared(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number,
): number {
  if (segmentsMeet(ax, az, bx, bz, cx, cz, dx, dz)) return 0;
  const abx = bx - ax;
  const abz = bz - az;
  const cdx = dx - cx;
  const cdz = dz - cz;
  return Math.min(
    squaredToSegment(cx, cz, ax, az, abx, abz, abx * abx + abz * abz),
    squaredToSegment(dx, dz, ax, az, abx, abz, abx * abx + abz * abz),
    squaredToSegment(ax, az, cx, cz, cdx, cdz, cdx * cdx + cdz * cdz),
    squaredToSegment(bx, bz, cx, cz, cdx, cdz, cdx * cdx + cdz * cdz),
  );
}

/**
 * How near the ring comes to any of the road's `segments`, in metres: 0 where
 * a segment crosses it or lies inside it.
 */
function ringToRoad(ring: Ring, road: DrawnRoadPoints, segments: readonly number[]): number {
  const n = ring.length / 2;
  const points = road.points;
  let least = Number.POSITIVE_INFINITY;
  for (const segment of segments) {
    const ax = points[segment * 2] as number;
    const az = points[segment * 2 + 1] as number;
    const bx = points[segment * 2 + 2] as number;
    const bz = points[segment * 2 + 3] as number;
    if (insideRing(ring, ax, az)) return 0;
    for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
      least = Math.min(
        least,
        segmentToSegmentSquared(
          ring[j * 2] as number,
          ring[j * 2 + 1] as number,
          ring[i * 2] as number,
          ring[i * 2 + 1] as number,
          ax,
          az,
          bx,
          bz,
        ),
      );
    }
  }
  return Math.sqrt(least);
}

/** The farthest any vertex of `ring` is from `(x, z)`. */
function radiusAbout(ring: Ring, x: number, z: number): number {
  let most = 0;
  for (let i = 0; i + 1 < ring.length; i += 2) {
    most = Math.max(most, Math.hypot((ring[i] as number) - x, (ring[i + 1] as number) - z));
  }
  return most;
}

/** The convex hull of a ring's vertices, counter-clockwise, as pairs. */
function convexHull(ring: Ring): [number, number][] {
  const points: [number, number][] = [];
  for (let i = 0; i + 1 < ring.length; i += 2) {
    points.push([ring[i] as number, ring[i + 1] as number]);
  }
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: [number, number], a: [number, number], b: [number, number]): number =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [];
  for (const point of points) {
    while (
      lower.length >= 2 &&
      cross(
        lower[lower.length - 2] as [number, number],
        lower[lower.length - 1] as [number, number],
        point,
      ) <= 0
    ) {
      lower.pop();
    }
    lower.push(point);
  }
  const upper: [number, number][] = [];
  for (let i = points.length - 1; i >= 0; i -= 1) {
    const point = points[i] as [number, number];
    while (
      upper.length >= 2 &&
      cross(
        upper[upper.length - 2] as [number, number],
        upper[upper.length - 1] as [number, number],
        point,
      ) <= 0
    ) {
      upper.pop();
    }
    upper.push(point);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/**
 * The minimum-area rectangle around a ring — by its hull's edges, one of
 * which a minimum-area rectangle always has a side along — with its long axis
 * named. #1540's roof rule reads its area and its long side.
 */
export function minimumAreaRectangle(ring: Ring): Rectangle & { readonly area: number } {
  const hull = convexHull(ring);
  let best: (Rectangle & { readonly area: number }) | undefined;
  for (let i = 0; i < hull.length; i += 1) {
    const [ax, az] = hull[i] as [number, number];
    const [bx, bz] = hull[(i + 1) % hull.length] as [number, number];
    const length = Math.hypot(bx - ax, bz - az);
    if (!(length > 0)) continue;
    const ex = (bx - ax) / length;
    const ez = (bz - az) / length;
    let minE = Number.POSITIVE_INFINITY;
    let maxE = Number.NEGATIVE_INFINITY;
    let minN = Number.POSITIVE_INFINITY;
    let maxN = Number.NEGATIVE_INFINITY;
    for (const [x, z] of hull) {
      const e = (x - ax) * ex + (z - az) * ez;
      const n = -(x - ax) * ez + (z - az) * ex;
      minE = Math.min(minE, e);
      maxE = Math.max(maxE, e);
      minN = Math.min(minN, n);
      maxN = Math.max(maxN, n);
    }
    const area = (maxE - minE) * (maxN - minN);
    if (best !== undefined && area >= best.area) continue;
    const midE = (minE + maxE) / 2;
    const midN = (minN + maxN) / 2;
    const cx = ax + ex * midE - ez * midN;
    const cz = az + ez * midE + ex * midN;
    const alongE = (maxE - minE) / 2;
    const alongN = (maxN - minN) / 2;
    best =
      alongE >= alongN
        ? { cx, cz, ux: ex, uz: ez, halfLong: alongE, halfShort: alongN, area }
        : { cx, cz, ux: -ez, uz: ex, halfLong: alongN, halfShort: alongE, area };
  }
  return best ?? { cx: 0, cz: 0, ux: 1, uz: 0, halfLong: 0, halfShort: 0, area: 0 };
}

/**
 * How far a height may sit from `3L + 2` and still be read as levels-derived:
 * **0.01 m** — #1629.
 */
export const LEVELS_HEIGHT_TOLERANCE_METRES = 0.01;

/**
 * The storeys for a mapped height, or {@link DEFAULT_STOREYS} for none: never 0.
 *
 * #1629: where OSM has `building:levels` and no `height`, Protomaps writes
 * `height = max(levels, 1) × 3 + 2` (`Buildings.java` §`parseHeight`, ADR 0054's
 * amendment of 2026-10-24). A height within {@link LEVELS_HEIGHT_TOLERANCE_METRES}
 * of `3L + 2` for a whole `L ≥ 1` is read as `L` storeys; every other height
 * is over {@link STOREY_METRES}, rounded, as P-10 has it.
 */
export function storeysFor(heightMetres: number | null): number {
  if (heightMetres === null || !Number.isFinite(heightMetres)) return DEFAULT_STOREYS;
  const levels = Math.round((heightMetres - 2) / STOREY_METRES);
  if (
    levels >= 1 &&
    Math.abs(heightMetres - (levels * STOREY_METRES + 2)) <= LEVELS_HEIGHT_TOLERANCE_METRES
  ) {
    return levels;
  }
  return Math.max(1, Math.round(heightMetres / STOREY_METRES));
}

/**
 * How far a wall may rise above `building:levels` storeys of
 * {@link STOREY_METRES} and keep them that tall: **2 m** — #1790, the `+ 2` of
 * #1629's `3L + 2`. Every window's head is more than two thirds of a storey
 * up it (`facade.ts` §`windowStoreysOf`), so no row is laid in that room.
 */
export const LEVELS_ROOM_METRES = 2;

/**
 * How tall a storey of windows is on a wall `wallHeight` metres from the floor
 * to the eaves that is tagged `building:levels` = `levels` — #1790: the
 * eaves stay at the mapped height (ADR 0054's amendment of 2026-10-24), and
 * the levels place the windows in the wall. {@link STOREY_METRES} where
 * `levels` of those fill it to within {@link LEVELS_ROOM_METRES} — #1629's
 * `3L + 2`, drawn as today; otherwise the wall split into `levels` evenly, so
 * the facade lays exactly `levels` rows of windows.
 */
export function storeyMetresOf(wallHeight: number, levels: number): number {
  const room = wallHeight - levels * STOREY_METRES;
  return room >= 0 && room <= LEVELS_ROOM_METRES ? STOREY_METRES : wallHeight / levels;
}

/**
 * A mapped `building:levels` as a storey count — #1790: a whole number in the
 * decoder's own bounds, or none. The decoder clamps it, but a corridor read
 * back from the device's store is held only to a finite number
 * (`world-data/corridor.ts` §`buildingFieldsOfPacked`), and a negative or
 * fractional count would write a facade `top` that is another face's code.
 */
function levelsOf(levels: number | null): number | null {
  const { min, max } = BUILDING_FIELD_RULES.levels;
  return levels !== null && Number.isInteger(levels) && levels >= min && levels <= max
    ? levels
    : null;
}

/** The least and most storeys an untagged footprint is chosen between, inclusive. */
export type StoreysRange = readonly [least: number, most: number];

/**
 * #1634's table, the conservative rule (the research's open question 4 on
 * #1628): the storeys an untagged footprint is chosen between, by urban class
 * and by use — residential, every other use, and a large commercial footprint
 * ({@link LARGE_COMMERCIAL_AREA}). `unknown` is today's
 * {@link DEFAULT_STOREYS}, whatever the use.
 */
export const UNTAGGED_STOREYS: Readonly<
  Record<
    UrbanClass,
    {
      readonly residential: StoreysRange;
      readonly other: StoreysRange;
      readonly large: StoreysRange;
    }
  >
> = {
  unknown: {
    residential: [DEFAULT_STOREYS, DEFAULT_STOREYS],
    other: [DEFAULT_STOREYS, DEFAULT_STOREYS],
    large: [DEFAULT_STOREYS, DEFAULT_STOREYS],
  },
  rural: { residential: [1, 2], other: [1, 2], large: [1, 2] },
  village: { residential: [1, 2], other: [1, 2], large: [1, 2] },
  town: { residential: [2, 3], other: [2, 4], large: [2, 4] },
  'city-centre': { residential: [3, 4], other: [3, 4], large: [4, 5] },
};

/** A commercial footprint is large from this area, square metres: **1 500** (#1634). */
export const LARGE_COMMERCIAL_AREA = 1_500;

/** How near a tagged footprint's centroid is for it to be a neighbour: **100 m** (#1634). */
export const TAGGED_NEIGHBOUR_METRES = 100;

/** How many tagged neighbours an untagged footprint needs before they decide: **2** (#1634). */
export const TAGGED_NEIGHBOURS_MIN = 2;

/**
 * The most storeys an untagged footprint in a `city-centre` is clamped up to
 * by its tagged neighbours: **12** (#1634). Outside a city centre the clamp
 * never goes above the table's most.
 */
export const UNTAGGED_CITY_MAX_STOREYS = 12;

/**
 * The storeys of a footprint with no mapped height — #1634, finishing ADR 0054
 * D-7's "chosen by `kind` and footprint area and hashed per footprint".
 *
 * `share` is the footprint's seeded draw in `[0, 1)`, which picks a whole
 * number of storeys in {@link UNTAGGED_STOREYS}' range for `urban` and `use`.
 * `neighbours` is the median storeys of the tagged footprints within
 * {@link TAGGED_NEIGHBOUR_METRES}, or `undefined` where there are fewer than
 * {@link TAGGED_NEIGHBOURS_MIN}: with one, the pick is clamped to within a
 * storey of it — and may go below the table, and in a `city-centre` above it
 * to {@link UNTAGGED_CITY_MAX_STOREYS}, the only way an untagged building is a
 * tower. ⚠️ `unknown` is {@link DEFAULT_STOREYS}, neighbours or not: with no
 * class the world is today's (ADR 0054 D-4).
 */
export function untaggedStoreys(
  urban: UrbanClass,
  use: FootprintUse,
  area: number,
  neighbours: number | undefined,
  share: number,
): number {
  if (urban === 'unknown') return DEFAULT_STOREYS;
  const row = UNTAGGED_STOREYS[urban];
  const [least, most] =
    use === 'residential'
      ? row.residential
      : use === 'commercial' && area >= LARGE_COMMERCIAL_AREA
        ? row.large
        : row.other;
  const picked = least + Math.min(most - least, Math.floor(share * (most - least + 1)));
  if (neighbours === undefined) return picked;
  const ceiling = urban === 'city-centre' ? UNTAGGED_CITY_MAX_STOREYS : most;
  const clamped = Math.min(Math.max(picked, Math.ceil(neighbours - 1)), Math.floor(neighbours + 1));
  return Math.min(clamped, ceiling);
}

/** The side of a cell of {@link TaggedNeighbours}' grid: {@link TAGGED_NEIGHBOUR_METRES}. */
const TAGGED_CELL_METRES = TAGGED_NEIGHBOUR_METRES;

/** A cell's key: a number, 16 bits an axis about 0x8000 — thousands of kilometres of 100 m cells. */
function taggedCell(ix: number, iz: number): number {
  return (ix + 0x8000) * 0x1_0000 + (iz + 0x8000);
}

/**
 * The corridor's footprints with a mapped height, by centroid — #1634, built
 * once a planning. Only `building` features, as `urban-class.ts` counts them:
 * a `building_part` stands inside its building.
 */
class TaggedNeighbours {
  /** `x, z, storeys` triples by cell, keyed as `mapped-buildings.ts` keys its cells. */
  readonly #cells = new Map<number, number[]>();
  /** Scratch: the storeys of one query's neighbours. */
  readonly #near: number[] = [];

  constructor(buildings: readonly BuildingFeature[]) {
    for (const building of buildings) {
      const outer = building.rings[0];
      if (building.kind !== 'building' || building.heightMetres === null) continue;
      if (!Number.isFinite(building.heightMetres) || outer === undefined || outer.length < 6) {
        continue;
      }
      const { x, z } = centroidOf(outer);
      const key = taggedCell(
        Math.floor(x / TAGGED_CELL_METRES),
        Math.floor(z / TAGGED_CELL_METRES),
      );
      const cell = this.#cells.get(key) ?? [];
      cell.push(x, z, storeysFor(building.heightMetres));
      this.#cells.set(key, cell);
    }
  }

  /** The median storeys of the tagged footprints within reach of `(x, z)`; `undefined` for too few. */
  medianNear(x: number, z: number): number | undefined {
    const near = this.#near;
    near.length = 0;
    const ix = Math.floor(x / TAGGED_CELL_METRES);
    const iz = Math.floor(z / TAGGED_CELL_METRES);
    const reach = TAGGED_NEIGHBOUR_METRES * TAGGED_NEIGHBOUR_METRES;
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const cell = this.#cells.get(taggedCell(ix + dx, iz + dz));
        if (cell === undefined) continue;
        for (let at = 0; at + 2 < cell.length; at += 3) {
          const ex = (cell[at] as number) - x;
          const ez = (cell[at + 1] as number) - z;
          if (ex * ex + ez * ez <= reach) near.push(cell[at + 2] as number);
        }
      }
    }
    if (near.length < TAGGED_NEIGHBOURS_MIN) return undefined;
    near.sort((a, b) => a - b);
    const middle = Math.floor(near.length / 2);
    const upper = near[middle] as number;
    return near.length % 2 === 1 ? upper : ((near[middle - 1] as number) + upper) / 2;
  }
}

/** The cell of {@link StreetSetbacks}' and {@link HomeNeighbours}' grids, metres: **50**. */
const SETBACK_CELL_METRES = 50;

/** A grid cell's key, as {@link RingGrid} keys its own. */
function setbackCell(ix: number, iz: number): number {
  return (ix + 0x8000) * 0x1_0000 + (iz + 0x8000);
}

/** Every grid cell a box meets, `minX, maxX, minZ, maxZ` grown by `reach`. */
function cellsOf(
  [minX, maxX, minZ, maxZ]: readonly [number, number, number, number],
  reach: number,
  each: (key: number) => void,
): void {
  for (
    let ix = Math.floor((minX - reach) / SETBACK_CELL_METRES);
    ix <= Math.floor((maxX + reach) / SETBACK_CELL_METRES);
    ix += 1
  ) {
    for (
      let iz = Math.floor((minZ - reach) / SETBACK_CELL_METRES);
      iz <= Math.floor((maxZ + reach) / SETBACK_CELL_METRES);
      iz += 1
    ) {
      each(setbackCell(ix, iz));
    }
  }
}

/**
 * The squared distance between two segments — #2023: 0 only where they cross
 * or touch. Not {@link segmentToSegmentSquared}, whose {@link segmentsMeet}
 * calls two collinear segments met however far apart they lie on their line,
 * which two mirrored footprints' end walls are.
 */
function segmentGapSquared(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number,
): number {
  const side = (px: number, pz: number, qx: number, qz: number, rx: number, rz: number): number =>
    Math.sign((qx - px) * (rz - pz) - (qz - pz) * (rx - px));
  // A proper crossing: each segment's ends strictly either side of the other's line.
  if (
    side(ax, az, bx, bz, cx, cz) * side(ax, az, bx, bz, dx, dz) < 0 &&
    side(cx, cz, dx, dz, ax, az) * side(cx, cz, dx, dz, bx, bz) < 0
  ) {
    return 0;
  }
  // Otherwise the nearest pair has an end of one: a touch or an overlap reads 0 here.
  const abx = bx - ax;
  const abz = bz - az;
  const cdx = dx - cx;
  const cdz = dz - cz;
  return Math.min(
    squaredToSegment(cx, cz, ax, az, abx, abz, abx * abx + abz * abz),
    squaredToSegment(dx, dz, ax, az, abx, abz, abx * abx + abz * abz),
    squaredToSegment(ax, az, cx, cz, cdx, cdz, cdx * cdx + cdz * cdz),
    squaredToSegment(bx, bz, cx, cz, cdx, cdz, cdx * cdx + cdz * cdz),
  );
}

/** The least distance from any edge of `ring` to the segment `(ax, az)`–`(bx, bz)`, squared. */
function ringToSegmentSquared(ring: Ring, ax: number, az: number, bx: number, bz: number): number {
  const n = ring.length / 2;
  let least = Number.POSITIVE_INFINITY;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    least = Math.min(
      least,
      segmentGapSquared(
        ring[j * 2] as number,
        ring[j * 2 + 1] as number,
        ring[i * 2] as number,
        ring[i * 2 + 1] as number,
        ax,
        az,
        bx,
        bz,
      ),
    );
  }
  return least;
}

/**
 * A footprint's street — #2023, spike 0033: a `ground` street but a service
 * road and a highway (`cross-streets.ts` §`widthClassOf`). A service road is
 * left out because the nearest road to a small footprint is mostly its own drive.
 */
function setbackStreet(street: StreetFeature): boolean {
  const width = widthClassOf(street);
  return street.grade === 'ground' && width !== 'service' && width !== 'highway';
}

/**
 * A main street — #2026: a `ground` primary, secondary or tertiary road
 * ({@link MAIN_STREET_DETAILS}). The `kind_detail` is the OSM `highway` value,
 * which only a `major_road` carries, so it is the whole test.
 */
function mainStreet(street: StreetFeature): boolean {
  return street.grade === 'ground' && MAIN_STREET_DETAILS.has(street.kindDetail);
}

/**
 * A corridor's streets that a footprint stands back from, in a grid — #2023:
 * those `keeps` admits, {@link setbackStreet}'s or since #2026 {@link mainStreet}'s.
 */
class StreetSetbacks {
  /** `ax, az, bx, bz` a segment. */
  readonly #segments: number[] = [];
  readonly #cells = new Map<number, number[]>();

  constructor(streets: readonly StreetFeature[], keeps: (street: StreetFeature) => boolean) {
    for (const street of streets) {
      if (!keeps(street)) continue;
      const line = street.line;
      for (let i = 0; i + 3 < line.length; i += 2) {
        const segment = this.#segments.length / 4;
        const ax = line[i] as number;
        const az = line[i + 1] as number;
        const bx = line[i + 2] as number;
        const bz = line[i + 3] as number;
        this.#segments.push(ax, az, bx, bz);
        cellsOf(
          [Math.min(ax, bx), Math.max(ax, bx), Math.min(az, bz), Math.max(az, bz)],
          0,
          (key) => {
            const cell = this.#cells.get(key);
            if (cell === undefined) this.#cells.set(key, [segment]);
            else cell.push(segment);
          },
        );
      }
    }
  }

  /** How far `ring` stands from the nearest street, metres, at most {@link SETBACK_SEARCH_METRES}. */
  of(ring: Ring): number {
    const seen = new Set<number>();
    let least = SETBACK_SEARCH_METRES * SETBACK_SEARCH_METRES;
    const segments = this.#segments;
    cellsOf(boundsOf(ring), SETBACK_SEARCH_METRES, (key) => {
      for (const segment of this.#cells.get(key) ?? []) {
        if (seen.has(segment)) continue;
        seen.add(segment);
        const at = segment * 4;
        least = Math.min(
          least,
          ringToSegmentSquared(
            ring,
            segments[at] as number,
            segments[at + 1] as number,
            segments[at + 2] as number,
            segments[at + 3] as number,
          ),
        );
      }
    });
    return Math.sqrt(least);
  }
}

/** #2023: the mapped types a house-sized neighbour may carry — a home's; untagged is one too. */
const HOME_FAMILIES: ReadonlySet<BuildingFamily> = new Set([
  'house',
  'bungalow',
  'terrace',
  'residential',
]);

/**
 * A corridor's house-sized footprints, in a grid — #2023, spike 0033: each
 * one untagged or mapped as a home ({@link HOME_FAMILIES}), of
 * {@link HOUSE_SIZED_AREA}, by its index in the corridor's buildings. Each
 * one's setback is measured the first time it is asked for, and kept.
 */
class HomeNeighbours {
  readonly #rings = new Map<number, Ring>();
  readonly #cells = new Map<number, number[]>();
  readonly #setbacks = new Map<number, number>();
  readonly #streets: StreetSetbacks;

  constructor(buildings: readonly BuildingFeature[], streets: StreetSetbacks) {
    this.#streets = streets;
    buildings.forEach((building, index) => {
      // A part stands inside its building: it is not a neighbour.
      if (building.kind !== 'building') return;
      const outer = building.rings[0];
      if (outer === undefined || outer.length < 6) return;
      const family = buildingFamilyOf(building.buildingType, building.landmark);
      if (family !== undefined && !HOME_FAMILIES.has(family)) return;
      const area = footprintArea(building.rings);
      if (area < HOUSE_SIZED_AREA[0] || area > HOUSE_SIZED_AREA[1]) return;
      this.#rings.set(index, outer);
      cellsOf(boundsOf(outer), 0, (key) => {
        const cell = this.#cells.get(key);
        if (cell === undefined) this.#cells.set(key, [index]);
        else cell.push(index);
      });
    });
  }

  /**
   * The setback of the house-sized footprint, not the `own`th, whose outline
   * comes nearest `ring`'s, if it comes within `metres`; else `undefined`.
   * Only a footprint the planner `kept` counts (the owner's ruling of
   * 2026-11-03), asked only of one that would be nearer than any so far.
   */
  setbackNear(
    own: number,
    ring: Ring,
    metres: number,
    kept: (index: number) => boolean,
  ): number | undefined {
    let nearest: number | undefined;
    let least = metres * metres;
    const seen = new Set<number>();
    cellsOf(boundsOf(ring), metres, (key) => {
      for (const index of this.#cells.get(key) ?? []) {
        if (index === own || seen.has(index)) continue;
        seen.add(index);
        const other = this.#rings.get(index) as Ring;
        const gap = ringToRingSquared(ring, other);
        if (gap <= least && kept(index)) {
          least = gap;
          nearest = index;
        }
      }
    });
    if (nearest === undefined) return undefined;
    let setback = this.#setbacks.get(nearest);
    if (setback === undefined) {
      setback = this.#streets.of(this.#rings.get(nearest) as Ring);
      this.#setbacks.set(nearest, setback);
    }
    return setback;
  }
}

/** The least distance between two rings, squared: 0 where one stands inside the other or they cross. */
function ringToRingSquared(a: Ring, b: Ring): number {
  if (insideRing(b, a[0] as number, a[1] as number)) return 0;
  if (insideRing(a, b[0] as number, b[1] as number)) return 0;
  const m = b.length / 2;
  let least = Number.POSITIVE_INFINITY;
  for (let k = 0, l = m - 1; k < m; l = k, k += 1) {
    least = Math.min(
      least,
      ringToSegmentSquared(
        a,
        b[l * 2] as number,
        b[l * 2 + 1] as number,
        b[k * 2] as number,
        b[k * 2 + 1] as number,
      ),
    );
  }
  return least;
}

/**
 * What an untagged footprint is measured against — #2023: the corridor's
 * streets and house-sized footprints, built the first time a footprint asks.
 */
class Untagged {
  readonly rules: InferenceRules;
  readonly #corridor: WorldCorridor;
  readonly #kept: (index: number) => boolean;
  #homes: HomeNeighbours | undefined;
  #streets: StreetSetbacks | undefined;
  #mainStreets: StreetSetbacks | undefined;

  /** `kept` says whether the planner keeps the corridor's `index`th footprint. */
  constructor(corridor: WorldCorridor, rules: InferenceRules, kept: (index: number) => boolean) {
    this.#corridor = corridor;
    this.rules = rules;
    this.#kept = kept;
  }

  /** The `own`th footprint's cues, its `outer` ring as mapped, its `area` and its stretch's class. */
  cuesOf(own: number, outer: Ring, area: number, urban: UrbanClass): UntaggedCues {
    const rectangle = minimumAreaRectangle(outer);
    const streets = (): StreetSetbacks => {
      this.#streets ??= new StreetSetbacks(this.#corridor.streets, setbackStreet);
      return this.#streets;
    };
    return {
      area,
      aspect: rectangle.halfShort > 0 ? rectangle.halfLong / rectangle.halfShort : 0,
      rectangularity: rectangle.area > 0 ? Math.abs(signedArea(outer)) / rectangle.area : 0,
      urban,
      setback: () => streets().of(outer),
      homeSetback: (metres) => {
        this.#homes ??= new HomeNeighbours(this.#corridor.buildings, streets());
        return this.#homes.setbackNear(own, outer, metres, this.#kept);
      },
      mainStreet: () => {
        this.#mainStreets ??= new StreetSetbacks(this.#corridor.streets, mainStreet);
        return this.#mainStreets.of(outer);
      },
    };
  }
}

/** An array of no floats, for every role a plan has nothing of. */
const NO_FLOATS = new Float32Array(0);

/**
 * One role's triangles as they are written, {@link FOOTPRINT_VERTEX_FLOATS} a
 * vertex: the floats a plan keeps, from the first one. A list of numbers held
 * each at twice the size and was copied out one at a time at the end, which
 * was a seventh of a city's whole plan (#4932).
 */
class TriangleFloats {
  #values = NO_FLOATS;
  length = 0;

  /** The array to write the next `count` at `length` on into, which counts them as written. */
  room(count: number): Float32Array {
    const length = this.length + count;
    if (length > this.#values.length) {
      const larger = new Float32Array(Math.max(length, this.#values.length * 4, 768));
      larger.set(this.#values);
      this.#values = larger;
    }
    this.length = length;
    return this.#values;
  }

  append(other: TriangleFloats): void {
    const from = this.length;
    this.room(other.length).set(other.taken(), from);
  }

  /** What is written, in an array of its own. */
  taken(): Float32Array {
    return this.#values.slice(0, this.length);
  }
}

/** A role's triangles while a plan is built: {@link FOOTPRINT_VERTEX_FLOATS} numbers a vertex. */
type Writing = Record<FootprintRole, TriangleFloats>;

type Vec = readonly [number, number, number];
type Pair = readonly [number, number];
type Three<T> = readonly [T, T, T];
type Four<T> = readonly [T, T, T, T];

/** A face's four style floats. @see STYLE_FLOATS */
type Style = Four<number>;

/** The photograph, with no style: what #1581 wrote on every face. */
const NO_STYLE: Style = [CLAD_PHOTOGRAPH, 0, 0, -1];

/**
 * What a face tells the facade shader besides its corners' `u, v`: its `top`
 * and `skip` ({@link FACADE_FLOATS}) and, since #1588, its style
 * ({@link STYLE_FLOATS}).
 */
interface Face {
  readonly top: number;
  readonly skip: number;
  readonly style: Style;
}

const PLAIN: Face = { top: FACADE_PLAIN, skip: -1, style: NO_STYLE };
const PAINTED: Face = { top: FACADE_PAINT, skip: -1, style: NO_STYLE };

/** A plain face in `style`. */
function plainIn(style: Style): Face {
  return { top: FACADE_PLAIN, skip: -1, style };
}

/** A cladding's `clad` float: its code, and its course in metres in the fraction. @see STYLE_FLOATS */
export function cladOf(code: number, course = 0): number {
  return code + course;
}
const AT_NOUGHT: Pair = [0, 0];
const NO_FACADE: Four<Pair> = [AT_NOUGHT, AT_NOUGHT, AT_NOUGHT, AT_NOUGHT];

/**
 * One triangle into `into`, wound counter-clockwise seen from `normal`'s side,
 * each corner with its photograph's `uv` and, since #1581, its facade's.
 */
function triangle(
  into: TriangleFloats,
  corners: Three<Vec>,
  normal: Vec,
  uvs: Three<Pair>,
  face: Face = PLAIN,
  facade: Three<Pair> = [AT_NOUGHT, AT_NOUGHT, AT_NOUGHT],
): void {
  const [a, b, c] = corners;
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const facing =
    (uy * vz - uz * vy) * normal[0] +
    (uz * vx - ux * vz) * normal[1] +
    (ux * vy - uy * vx) * normal[2];
  const second = facing >= 0 ? 1 : 2;
  vertex(into, a, normal, uvs[0], face, facade[0]);
  vertex(into, corners[second], normal, uvs[second], face, facade[second]);
  vertex(
    into,
    corners[3 - second] as Vec,
    normal,
    uvs[3 - second] as Pair,
    face,
    facade[3 - second] as Pair,
  );
}

/** One corner of {@link triangle}: its {@link FOOTPRINT_VERTEX_FLOATS} floats, in their order. */
function vertex(
  into: TriangleFloats,
  at: Vec,
  normal: Vec,
  uv: Pair,
  { top, skip, style }: Face,
  facade: Pair,
): void {
  const from = into.length;
  const values = into.room(FOOTPRINT_VERTEX_FLOATS);
  values[from] = at[0];
  values[from + 1] = at[1];
  values[from + 2] = at[2];
  values[from + 3] = normal[0];
  values[from + 4] = normal[1];
  values[from + 5] = normal[2];
  values[from + 6] = uv[0];
  values[from + 7] = uv[1];
  values[from + 8] = facade[0];
  values[from + 9] = facade[1];
  values[from + 10] = top;
  values[from + 11] = skip;
  values[from + 12] = style[0];
  values[from + 13] = style[1];
  values[from + 14] = style[2];
  values[from + 15] = style[3];
}

/** A quad `a b c d` (in order round it) as two triangles facing `normal`. */
function quad(
  into: TriangleFloats,
  corners: Four<Vec>,
  normal: Vec,
  uv: Four<Pair>,
  face: Face = PLAIN,
  facade: Four<Pair> = NO_FACADE,
): void {
  const [a, b, c, d] = corners;
  triangle(into, [a, b, c], normal, [uv[0], uv[1], uv[2]], face, [facade[0], facade[1], facade[2]]);
  triangle(into, [a, c, d], normal, [uv[0], uv[2], uv[3]], face, [facade[0], facade[2], facade[3]]);
}

/** Which of a box's ends {@link box} draws. */
interface BoxEnds {
  readonly top: boolean;
  readonly bottom: boolean;
}

/**
 * A box's four upright faces into `into`, and its top and bottom where asked —
 * #1581: a chimney, a canopy, a post. Centred on `centre`, `half` either way
 * along `axis` and along its normal `(az, −ax)`, from `bottom` to `top`;
 * `u, v` in bays and storeys of plan from `floor`. With `faced` (#2100) the
 * upright faces carry those `u, v` as their facade too, as a wall's do, so
 * the shader's weathering reads each point's height above the floor, not
 * nought: a steeple's tower is grimed at its foot, not all the way up.
 */
function box(
  into: TriangleFloats,
  centre: Pair,
  axis: Pair,
  half: Pair,
  heights: readonly [bottom: number, top: number, floor: number],
  face: Face,
  ends: BoxEnds,
  faced = false,
): void {
  const [cx, cz] = centre;
  const [ex, ez] = axis;
  const nx = ez;
  const nz = -ex;
  const [halfE, halfN] = half;
  const [bottom, top, floor] = heights;
  const at = (e: number, n: number, y: number): Vec => [
    cx + ex * e + nx * n,
    y,
    cz + ez * e + nz * n,
  ];
  const v0 = (bottom - floor) / STOREY_METRES;
  const v1 = (top - floor) / STOREY_METRES;
  // Each face's two bottom corners `(e, n)`, its normal, and its width.
  const sides: readonly (readonly [Pair, Pair, Vec, number])[] = [
    [[-halfE, halfN], [halfE, halfN], [nx, 0, nz], 2 * halfE],
    [[halfE, -halfN], [-halfE, -halfN], [-nx, 0, -nz], 2 * halfE],
    [[halfE, halfN], [halfE, -halfN], [ex, 0, ez], 2 * halfN],
    [[-halfE, -halfN], [-halfE, halfN], [-ex, 0, -ez], 2 * halfN],
  ];
  for (const [[e0, n0], [e1, n1], normal, width] of sides) {
    const u1 = width / BAY_METRES;
    const uv: Four<Pair> = [
      [0, v0],
      [u1, v0],
      [u1, v1],
      [0, v1],
    ];
    quad(
      into,
      [at(e0, n0, bottom), at(e1, n1, bottom), at(e1, n1, top), at(e0, n0, top)],
      normal,
      uv,
      face,
      faced ? uv : NO_FACADE,
    );
  }
  const cap = (y: number, normal: Vec): void => {
    const u = halfE / STOREY_METRES;
    const v = halfN / STOREY_METRES;
    quad(
      into,
      [at(-halfE, -halfN, y), at(halfE, -halfN, y), at(halfE, halfN, y), at(-halfE, halfN, y)],
      normal,
      [
        [-u, -v],
        [u, -v],
        [u, v],
        [-u, v],
      ],
      face,
    );
  };
  if (ends.top) cap(top, [0, 1, 0]);
  if (ends.bottom) cap(bottom, [0, -1, 0]);
}

/**
 * How many window bays a wall `length` metres long has — #1581: one a
 * {@link BAY_METRES}, rounded, and at least one, so every wall's bays are
 * whole and its windows centred in them, never cut by a corner; none on a
 * wall shorter than {@link WINDOW_MIN_WALL_METRES}.
 */
export function baysOf(length: number): number {
  if (!(length >= WINDOW_MIN_WALL_METRES)) return 0;
  return Math.max(1, Math.round(length / BAY_METRES));
}

/** Where a plan's windows go, for {@link ringWalls}: under `top` storeys, and none behind the door. */
interface Windows {
  /** The eaves, in storeys above the floor. @see FACADE_FLOATS */
  readonly top: number;
  /**
   * #1790: how tall a storey of these windows is, metres — the facade's `v`
   * counts them; {@link STOREY_METRES} where absent ({@link storeyMetresOf}).
   */
  readonly storey?: number;
  /** The outer ring's edge the front door is on, or −1. */
  readonly doorEdge: number;
  /** #1588: the walls' `clad` and `flags` ({@link STYLE_FLOATS}). */
  readonly clad: number;
  readonly flags: number;
  /** #1588: the door edge's picture-window bay on the ground storey, or −1. */
  readonly picture: number;
  /**
   * The long axis (unit) of a gable roof: a wall across it is a gable end, which
   * stands the gable's triangle on its top and so has no eaves over it (#1658).
   */
  readonly gableAxis?: readonly [x: number, z: number];
  /**
   * #1660: a split gable roof's rectangles. A wall is then a gable end where
   * it stands on no rectangle's long side ({@link gableEndAmong}).
   */
  readonly gableRectangles?: readonly Rectangle[];
  /**
   * #1785: a side-hipped roof's rectangles and the end each hips (`1` along
   * its `+u`). A wall at that end is under the hip's eaves, not a gable end.
   */
  readonly hipped?: { readonly rectangles: readonly Rectangle[]; readonly end: number };
  /**
   * #1791: no window on any wall — a mapped garage's or shed's. Each wall is
   * then drawn as one too short for a window is: plain, in the walls' style.
   */
  readonly blind?: boolean;
  /**
   * #1795: the door's wall an odd number of bays — one more where
   * {@link baysOf} counts an even number — so the door stands in the middle
   * bay and the windows are mirrored about it: a town hall's and a school's.
   */
  readonly oddFront?: boolean;
  /**
   * #4870: how many whole storeys of a tower on a slope stand over the ground
   * under its ground floor, on its downhill side. Every wall but the door's
   * has its windows down there too (rule 4 in the header says why not that one).
   */
  readonly below?: number;
}

/** How near a wall must stand to a rectangle's side to be under its eaves: **0.5 m** (#1660). */
const EAVES_SIDE_METRES = 0.5;

/**
 * Whether the wall from `(ax, az)` to `(bx, bz)` is a gable end of a split
 * gable roof — #1660: it runs along no rectangle's long side, so no eaves
 * overhang it. A wall that is one wing's end and another's side (an L's
 * outer wall, where the wings meet) is under the side's eaves.
 */
function gableEndAmong(
  rectangles: readonly Rectangle[],
  ends: readonly [ax: number, az: number, bx: number, bz: number],
): boolean {
  const [ax, az, bx, bz] = ends;
  const length = Math.hypot(bx - ax, bz - az);
  const mx = (ax + bx) / 2;
  const mz = (az + bz) / 2;
  for (const each of rectangles) {
    const along = Math.abs(((bx - ax) * each.ux + (bz - az) * each.uz) / length);
    if (along < Math.SQRT1_2) continue;
    const a = (mx - each.cx) * each.ux + (mz - each.cz) * each.uz;
    const c = -(mx - each.cx) * each.uz + (mz - each.cz) * each.ux;
    if (
      Math.abs(Math.abs(c) - each.halfShort) <= EAVES_SIDE_METRES &&
      Math.abs(a) <= each.halfLong + EAVES_SIDE_METRES
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Whether the wall from `(ax, az)` to `(bx, bz)` stands across a rectangle's
 * long axis at its `end` — #1785: under a side-hipped roof's hip, and so
 * under its eaves.
 */
function underHipAmong(
  rectangles: readonly Rectangle[],
  end: number,
  ends: readonly [ax: number, az: number, bx: number, bz: number],
): boolean {
  const [ax, az, bx, bz] = ends;
  const length = Math.hypot(bx - ax, bz - az);
  const mx = (ax + bx) / 2;
  const mz = (az + bz) / 2;
  return rectangles.some((each) => {
    const along = Math.abs(((bx - ax) * each.ux + (bz - az) * each.uz) / length);
    if (along >= Math.SQRT1_2) return false;
    const a = (mx - each.cx) * each.ux + (mz - each.cz) * each.uz;
    const c = -(mx - each.cx) * each.uz + (mz - each.cz) * each.ux;
    return (
      Math.abs(a - end * each.halfLong) <= EAVES_SIDE_METRES &&
      Math.abs(c) <= each.halfShort + EAVES_SIDE_METRES
    );
  });
}

/** How {@link ringWalls} draws. */
interface WallOptions {
  /** A second face the other way (a parapet's back). */
  readonly inside?: boolean;
  /** #1581's facade on every wall. */
  readonly windows?: Windows;
  /**
   * #1588: a plain face in this style, its `u, v` in metres round the ring
   * and up from `from` — a plinth's foundation.
   */
  readonly metres?: Style;
  /**
   * #1635: the outer ring's party walls, and the building's eaves. A party
   * wall's stretch is drawn only above a lower neighbour's roof
   * ({@link partyFaceFrom}), with no window, door or shutter.
   */
  readonly party?: { readonly walls: readonly PartyWall[]; readonly eaves: number };
  /**
   * #1679: the outer ring's faces are under a cornice whose lower edge is
   * this many storeys above `from` — a parapet's — and carry it as their
   * `skip` ({@link FACADE_FLOATS}). Not a party wall's stretch, nor a hole's.
   */
  readonly cornice?: number;
}

/**
 * Upright quads round each ring from `bottom` to `top`, facing away from the
 * building's material — out of the outer ring, into each hole — and, with
 * `inside`, a second face the other way (a parapet's back). `u` runs round
 * the ring in bays and `v` up it in storeys from `from`. With `windows`, each
 * wall carries #1581's facade ({@link FACADE_FLOATS}): its own whole bays
 * ({@link baysOf}), and on the door's edge no ground-floor window behind the
 * door — an odd count's middle bay; an even count's door stands between two
 * — and, since #1588, its style ({@link STYLE_FLOATS}): its cladding, its
 * windows' flags, its bay in metres and the door edge's picture window.
 * Since #1635 an outer edge with `party` walls is drawn in pieces: off them
 * as any wall, and on them only above a lower neighbour, plain.
 */
function ringWalls(
  into: TriangleFloats,
  rings: readonly Ring[],
  heights: readonly [bottom: number, top: number, from: number],
  options: WallOptions = {},
): void {
  const [bottom, top, from] = heights;
  const { inside = false, windows: all, metres, party, cornice } = options;
  rings.forEach((ring, index) => {
    // #1679: a cornice runs round the outer ring alone, so no hole's wall is under it.
    const windows =
      index > 0 && all !== undefined && (all.flags & STYLE_CORNICE) !== 0
        ? { ...all, flags: all.flags - STYLE_CORNICE }
        : all;
    const n = ring.length / 2;
    const counter = signedArea(ring) > 0;
    // Out of the outer ring is `(dz, −dx)` of a counter-clockwise edge; a
    // hole's walls face into the hole, which is the other way round it.
    const outward = (index === 0) === counter ? 1 : -1;
    let round = 0;
    for (let i = 0; i < n; i += 1) {
      const j = (i + 1) % n;
      const ax = ring[i * 2] as number;
      const az = ring[i * 2 + 1] as number;
      const bx = ring[j * 2] as number;
      const bz = ring[j * 2 + 1] as number;
      const length = Math.hypot(bx - ax, bz - az);
      if (!(length > 1e-6)) continue;
      const normal: Vec = [((bz - az) / length) * outward, 0, (-(bx - ax) / length) * outward];
      const shared =
        index === 0 && party !== undefined
          ? party.walls.filter((wall) => wall.edge === i)
          : NO_PARTY_WALLS;
      if (party === undefined || shared.length === 0) {
        wallPiece(into, [ax, az, bx, bz], normal, [round, length], heights, {
          inside,
          windows,
          metres,
          front: index === 0 && windows !== undefined && i === windows.doorEdge,
          ...(index === 0 && cornice !== undefined ? { cornice } : {}),
        });
        round += length;
        continue;
      }
      const ex = (bx - ax) / length;
      const ez = (bz - az) / length;
      for (const [s0, s1, wall] of edgePieces(length, shared)) {
        const ends: Four<number> = [ax + ex * s0, az + ez * s0, ax + ex * s1, az + ez * s1];
        const along: Pair = [round + s0, s1 - s0];
        if (wall === undefined) {
          wallPiece(into, ends, normal, along, heights, {
            inside,
            windows,
            metres,
            front: false,
            ...(cornice !== undefined ? { cornice } : {}),
          });
          continue;
        }
        const shows = partyFaceFrom(wall, party.eaves, bottom, top);
        if (shows === undefined) continue;
        // Plain, keeping only the cladding and a brick foundation: no window, door or shutter.
        const plain: Style | undefined =
          windows === undefined
            ? undefined
            : [windows.clad, windows.flags & STYLE_BRICK_FOUNDATION, 0, -1];
        wallPiece(into, ends, normal, along, [shows, top, from], {
          inside,
          windows: undefined,
          metres: plain ?? metres,
          front: false,
          plain: plain !== undefined,
        });
      }
      round += length;
    }
  });
}

/**
 * One upright quad of {@link ringWalls}, from `(ax, az)` to `(bx, bz)`, `round`
 * metres round its ring and `length` long — since #1635, which draws an edge
 * in pieces, a function of its own.
 */
function wallPiece(
  into: TriangleFloats,
  ends: Four<number>,
  normal: Vec,
  along: Pair,
  heights: readonly [bottom: number, top: number, from: number],
  options: {
    readonly inside: boolean;
    readonly windows: Windows | undefined;
    readonly metres: Style | undefined;
    readonly front: boolean;
    /** #1635: a party wall's face, plain in `metres`, its facade in bays and storeys as a wall's. */
    readonly plain?: boolean;
    /** #1679: a plain face's cornice over it. @see WallOptions */
    readonly cornice?: number;
  },
): void {
  const [ax, az, bx, bz] = ends;
  const [round, length] = along;
  const [bottom, top, from] = heights;
  const { inside, windows, metres, front } = options;
  const u0 = round / BAY_METRES;
  const u1 = (round + length) / BAY_METRES;
  const v0 = (bottom - from) / STOREY_METRES;
  const v1 = (top - from) / STOREY_METRES;
  const corners: Four<Vec> = [
    [ax, bottom, az],
    [bx, bottom, bz],
    [bx, top, bz],
    [ax, top, az],
  ];
  const uv: Four<Pair> = [
    [u0, v0],
    [u1, v0],
    [u1, v1],
    [u0, v1],
  ];
  const counted = windows === undefined || windows.blind === true ? 0 : baysOf(length);
  // #1795: an odd number on a town hall's or a school's front.
  const bays =
    front && windows?.oddFront === true && counted > 0 && counted % 2 === 0 ? counted + 1 : counted;
  // #1790: the facade's storeys are the mapped levels' where the plan has them.
  const storey = windows?.storey ?? STOREY_METRES;
  const below = front ? 0 : (windows?.below ?? 0);
  const f0 = (bottom - from) / storey + below;
  const f1 = (top - from) / storey + below;
  let face: Face = PLAIN;
  let facade: Four<Pair> = [
    [0, f0],
    [bays, f0],
    [bays, f1],
    [0, f1],
  ];
  if (windows !== undefined) {
    const axis = windows.gableAxis;
    // A gable end (its edge across the long axis) carries no eaves flag; since #1660 a split
    // roof's is one under no rectangle's long side.
    const gableEnd =
      (windows.gableRectangles === undefined
        ? axis !== undefined &&
          Math.abs(((bx - ax) * axis[0] + (bz - az) * axis[1]) / length) < Math.SQRT1_2
        : gableEndAmong(windows.gableRectangles, ends)) &&
      // #1785: a side-hipped roof's hipped end has eaves over it.
      (windows.hipped === undefined ||
        !underHipAmong(windows.hipped.rectangles, windows.hipped.end, ends));
    const flags =
      gableEnd && Math.floor(windows.flags / STYLE_EAVES) % 2 === 1
        ? windows.flags - STYLE_EAVES
        : windows.flags;
    const style: Style = [
      windows.clad,
      flags,
      bays > 0 ? length / bays : 0,
      front && bays > 0 ? windows.picture : -1,
    ];
    face =
      bays === 0
        ? plainIn(style)
        : {
            top: windows.top + below,
            skip: front && bays % 2 === 1 ? (bays - 1) / 2 : -1,
            style,
          };
  } else if (options.cornice !== undefined) {
    face = { top: FACADE_PLAIN, skip: options.cornice, style: NO_STYLE };
    // #1679: and a `u` along it, in bays round the ring as a wall's, from
    // which the shader finds the face's frame and so the sun's slant on it.
    facade = [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ];
  } else if (metres !== undefined) {
    face = plainIn(metres);
    if (options.plain !== true) {
      facade = [
        [round, bottom - from],
        [round + length, bottom - from],
        [round + length, top - from],
        [round, top - from],
      ];
    }
  }
  quad(into, corners, normal, uv, face, facade);
  if (inside) {
    const back: Vec = [-normal[0], 0, -normal[2]];
    quad(into, corners, back, uv);
  }
}

/**
 * A flat roof over the rings at `height`, facing up, `u, v` in storeys of
 * plan — or, since #2975, facing `up` as given, in `face`: a canopy's top and
 * its underside, painted.
 */
function flatRoof(
  into: TriangleFloats,
  rings: readonly Ring[],
  height: number,
  up: Vec = [0, 1, 0],
  face: Face = PLAIN,
): void {
  const indices = triangulate({ rings });
  const flat: number[] = [];
  for (const ring of rings) for (const each of ring) flat.push(each);
  const at = (index: number): Vec => [
    flat[index * 2] as number,
    height,
    flat[index * 2 + 1] as number,
  ];
  const uv = (index: number): Pair => [
    (flat[index * 2] as number) / STOREY_METRES,
    (flat[index * 2 + 1] as number) / STOREY_METRES,
  ];
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const a = indices[i] as number;
    const b = indices[i + 1] as number;
    const c = indices[i + 2] as number;
    triangle(into, [at(a), at(b), at(c)], up, [uv(a), uv(b), uv(c)], face);
  }
}

/** Where a pitched roof's ridge is, for a chimney to stand astride it. */
interface Ridge {
  readonly top: number;
  /** Half the ridge's length, along the long axis. */
  readonly half: number;
  /** #1785: how far across the long axis the ridge stands, toward `+v`; none, on it. */
  readonly offset?: number;
}

/** How a pitched roof is dressed — #1588. */
interface RoofDress {
  /** The slopes' style: shingles' course, or the photograph. */
  readonly roof: Style;
  /** A gable end's style: the walls' cladding. */
  readonly gable: Style;
  /**
   * Gutters under both long eaves, and a downpipe under the `side` one (`1`
   * along the rectangle's `+v`) at its `end` (`1` along `+u`), down to
   * `ground`; none where absent.
   */
  readonly gutters?: { readonly side: number; readonly end: number; readonly ground: number };
  /** #1784: how far the eaves overhang the walls across a slope; {@link EAVES_OVERHANG_METRES} where absent. */
  readonly overhang?: number;
}

/** A face of a box {@link boxFaces} draws: its normal, along the long axis, across it, or down. */
type BoxFace = 'a+' | 'a-' | 'c+' | 'y-';

/** No photograph on a painted face: its corners' texture coordinates, all nought. */
const UNMAPPED: Four<Pair> = [AT_NOUGHT, AT_NOUGHT, AT_NOUGHT, AT_NOUGHT];

/**
 * The asked `faces` of a box in a rectangle's frame — #1588: `a` along its
 * long axis, `c` across it on `side`, `y` up — painted (`trim`). A gutter, a
 * downpipe and its neck.
 */
function boxFaces(
  into: TriangleFloats,
  rectangle: Rectangle,
  side: number,
  extent: readonly [a: Pair, c: Pair, y: Pair],
  faces: readonly BoxFace[],
): void {
  const { cx, cz, ux, uz } = rectangle;
  const vx = -uz * side;
  const vz = ux * side;
  const [[a0, a1], [c0, c1], [y0, y1]] = extent;
  const at = (a: number, c: number, y: number): Vec => [
    cx + ux * a + vx * c,
    y,
    cz + uz * a + vz * c,
  ];
  for (const face of faces) {
    switch (face) {
      case 'a+':
      case 'a-': {
        const a = face === 'a+' ? a1 : a0;
        const sign = face === 'a+' ? 1 : -1;
        quad(
          into,
          [at(a, c0, y0), at(a, c1, y0), at(a, c1, y1), at(a, c0, y1)],
          [ux * sign, 0, uz * sign],
          UNMAPPED,
          PAINTED,
        );
        break;
      }
      case 'c+':
        quad(
          into,
          [at(a0, c1, y0), at(a1, c1, y0), at(a1, c1, y1), at(a0, c1, y1)],
          [vx, 0, vz],
          UNMAPPED,
          PAINTED,
        );
        break;
      case 'y-':
        quad(
          into,
          [at(a0, c0, y0), at(a1, c0, y0), at(a1, c1, y0), at(a0, c1, y0)],
          [0, -1, 0],
          UNMAPPED,
          PAINTED,
        );
        break;
    }
  }
}

/**
 * A pitched roof over the minimum-area rectangle, its ridge along the long
 * axis, rising from the eaves at `eaves` at `pitchDegrees` — #1540's gable,
 * and since #1581 a hip, both overhanging the walls
 * ({@link EAVES_OVERHANG_METRES}, {@link VERGE_OVERHANG_METRES}) and drawn
 * {@link ROOF_THICKNESS_METRES} thick: the slopes (`roof`), a gable's two
 * ends (`wall`), and the soffit under every slope and the fascia round every
 * edge (`trim`, painted). Since #1588 the slopes and the gable ends carry
 * `dress`'s styles — the slopes' facade `u, v` in metres along the eaves and
 * up the slope — and, with `dress.gutters`, a gutter hangs under each long
 * eave and a downpipe runs down one wall to the ground (`trim`).
 */
function pitchedRoof(
  writing: Writing,
  rectangle: Rectangle,
  heights: readonly [eaves: number, floor: number],
  shape: 'gable' | 'hip',
  pitchDegrees: number,
  dress: RoofDress,
): Ridge {
  const { cx, cz, ux, uz, halfLong, halfShort } = rectangle;
  const [eaves, floor] = heights;
  const vx = -uz;
  const vz = ux;
  const pitch = (pitchDegrees * Math.PI) / 180;
  const tan = Math.tan(pitch);
  const sin = Math.sin(pitch);
  const cos = Math.cos(pitch);
  const ridgeTop = eaves + halfShort * tan;
  const overhang = dress.overhang ?? EAVES_OVERHANG_METRES;
  const across = halfShort + overhang;
  const along = halfLong + (shape === 'gable' ? VERGE_OVERHANG_METRES : overhang);
  // Overhanging, the eaves line falls below the wall top by the overhang's drop.
  const eaveY = eaves - overhang * tan;
  const ridgeHalf = shape === 'gable' ? along : Math.max(0, halfLong - halfShort);
  const thick = ROOF_THICKNESS_METRES;
  const corner = (a: number, c: number, y: number): Vec => [
    cx + ux * a + vx * c,
    y,
    cz + uz * a + vz * c,
  ];
  const below = (p: Vec): Vec => [p[0], p[1] - thick, p[2]];
  const flip = (n: Vec): Vec => [-n[0], -n[1], -n[2]];
  const slopeUv = (a: number, upSlope: number): Pair => [
    a / STOREY_METRES,
    upSlope / STOREY_METRES,
  ];
  const inMetres = (uv: Pair): Pair => [uv[0] * STOREY_METRES, uv[1] * STOREY_METRES];
  const slopeFace = plainIn(dress.roof);
  const slopeLength = across / cos;
  // A slope: its top in `roof`, its soffit under it in `trim`.
  const slope = (corners: readonly Vec[], normal: Vec, uvs: readonly Pair[]): void => {
    if (corners.length === 4) {
      const c = corners as Four<Vec>;
      const u = uvs as Four<Pair>;
      quad(writing.roof, c, normal, u, slopeFace, [
        inMetres(u[0]),
        inMetres(u[1]),
        inMetres(u[2]),
        inMetres(u[3]),
      ]);
      quad(
        writing.trim,
        [below(c[0]), below(c[1]), below(c[2]), below(c[3])],
        flip(normal),
        u,
        PAINTED,
      );
    } else {
      const c = corners as Three<Vec>;
      const u = uvs as Three<Pair>;
      triangle(writing.roof, c, normal, u, slopeFace, [
        inMetres(u[0]),
        inMetres(u[1]),
        inMetres(u[2]),
      ]);
      triangle(writing.trim, [below(c[0]), below(c[1]), below(c[2])], flip(normal), u, PAINTED);
    }
  };
  // An edge of the roof, `p` to `q` along its top: the fascia under it, facing `normal`.
  const fascia = (p: Vec, q: Vec, normal: Vec): void => {
    const width = Math.hypot(q[0] - p[0], q[2] - p[2]) / BAY_METRES;
    quad(
      writing.trim,
      [below(p), below(q), q, p],
      normal,
      [
        [0, 0],
        [width, 0],
        [width, thick / STOREY_METRES],
        [0, thick / STOREY_METRES],
      ],
      PAINTED,
    );
  };
  for (const side of [1, -1]) {
    // Out and up, across the slope.
    const normal: Vec = [vx * side * sin, cos, vz * side * sin];
    const eaveA = corner(-along, across * side, eaveY);
    const eaveB = corner(along, across * side, eaveY);
    if (ridgeHalf > 1e-3) {
      slope(
        [eaveA, eaveB, corner(ridgeHalf, 0, ridgeTop), corner(-ridgeHalf, 0, ridgeTop)],
        normal,
        [
          slopeUv(-along, 0),
          slopeUv(along, 0),
          slopeUv(ridgeHalf, slopeLength),
          slopeUv(-ridgeHalf, slopeLength),
        ],
      );
    } else {
      // A hip over a square: a pyramid, its ridge a point.
      slope([eaveA, eaveB, corner(0, 0, ridgeTop)], normal, [
        slopeUv(-along, 0),
        slopeUv(along, 0),
        slopeUv(0, slopeLength),
      ]);
    }
    fascia(eaveA, eaveB, [vx * side, 0, vz * side]);
  }
  for (const end of [1, -1]) {
    const outward: Vec = [ux * end, 0, uz * end];
    if (shape === 'hip') {
      // A hipped end: the same pitch, from the eaves at the end up to the ridge's end.
      const normal: Vec = [ux * end * sin, cos, uz * end * sin];
      const left = corner(along * end, across, eaveY);
      const right = corner(along * end, -across, eaveY);
      slope([left, right, corner(ridgeHalf * end, 0, ridgeTop)], normal, [
        slopeUv(across, 0),
        slopeUv(-across, 0),
        slopeUv(0, slopeLength),
      ]);
      fascia(left, right, outward);
    } else {
      // A gable end: the wall's triangle up to the ridge, and a verge's fascia either side.
      const gableUv: Three<Pair> = [
        [halfShort / BAY_METRES, (eaves - floor) / STOREY_METRES],
        [-halfShort / BAY_METRES, (eaves - floor) / STOREY_METRES],
        [0, (ridgeTop - floor) / STOREY_METRES],
      ];
      triangle(
        writing.wall,
        [
          corner(halfLong * end, halfShort, eaves),
          corner(halfLong * end, -halfShort, eaves),
          corner(halfLong * end, 0, ridgeTop),
        ],
        outward,
        gableUv,
        plainIn(dress.gable),
        gableUv,
      );
      for (const side of [1, -1]) {
        fascia(
          corner(along * end, across * side, eaveY),
          corner(along * end, 0, ridgeTop),
          outward,
        );
      }
    }
  }
  if (dress.gutters !== undefined) {
    // #1588: a gutter hung on each long fascia, its top a little under the roof's edge.
    const top = eaveY - GUTTER.below;
    const bottom = top - GUTTER.depth;
    const out: Pair = [across, across + GUTTER.width];
    for (const side of [1, -1]) {
      boxFaces(
        writing.trim,
        rectangle,
        side,
        [[-along, along], out, [bottom, top]],
        ['c+', 'y-', 'a+', 'a-'],
      );
    }
    // And a downpipe down the wall near one corner, its neck out under the soffit to the gutter.
    const { side, end, ground } = dress.gutters;
    const a = end * (halfLong - DOWNPIPE.fromCorner);
    const half = DOWNPIPE.size / 2;
    const span: Pair = [a - half, a + half];
    boxFaces(
      writing.trim,
      rectangle,
      side,
      [span, [halfShort, halfShort + DOWNPIPE.size], [ground, bottom]],
      ['c+', 'a+', 'a-'],
    );
    boxFaces(
      writing.trim,
      rectangle,
      side,
      [span, [halfShort, across + GUTTER.width / 2], [bottom - DOWNPIPE.size, bottom]],
      ['y-', 'a+', 'a-'],
    );
  }
  return { top: ridgeTop, half: ridgeHalf };
}

/** Where a roof variant faces — #1785. */
interface VariantPlacing {
  /**
   * A saltbox's front: its short, steep slope is toward `+v` (`1`) or `−v`
   * (`−1`); since #1790 a skillion's low eave.
   */
  readonly front: number;
  /** A side-hipped roof's hipped end: `1` along `+u`, `−1` along `−u`. */
  readonly end: number;
}

/**
 * The pitch, degrees, at which a roof's lowest eave drops its overhang below
 * the walls' top — #1785: a gambrel's lower slope, and otherwise
 * `pitchDegrees`. A saltbox's steeper front shortens its overhang to keep
 * both eaves level (owner, 2026-10-30), so its drop is the back's. What a
 * porch's roof must pass under ({@link porchWallTopOf}).
 */
export function eavePitchOf(variant: PlanRoofVariant, pitchDegrees: number): number {
  return variant === 'gambrel' ? GAMBREL.lowerDegrees : pitchDegrees;
}

/** A point in a rectangle's frame: along its long axis, across it toward `+v`, and up. */
type Local = readonly [a: number, c: number, y: number];

/**
 * A pitched roof in one of #1785's variants over the minimum-area rectangle
 * (or one of #1660's), its eaves where {@link pitchedRoof}'s are — the walls'
 * top less the overhang's drop, {@link EAVES_OVERHANG_METRES} out — and drawn
 * as it draws: the slopes (`roof`), each gable end's wall (`wall`), the soffit
 * under every slope and the fascia round every edge (`trim`), and, with
 * `dress.gutters`, a gutter under each long eave and a downpipe.
 *
 * - `gambrel`: each side a lower slope at {@link GAMBREL}'s `lowerDegrees` up
 *   to a knee, and an upper one at its `upperDegrees` to the ridge; each gable
 *   end a pentagon.
 * - `half-hipped`: the gable's slopes at `pitchDegrees`, each gable's top
 *   clipped by a hip at the same pitch over {@link HALF_HIP}'s share of the
 *   half-width, so each gable end is a trapezoid.
 * - `saltbox`: the ridge {@link SALTBOX}'s `offset` toward `placing.front`,
 *   the back slope at `pitchDegrees` and the front steeper, both eaves at the
 *   walls' top; the front's overhang shortened so that its eave line is level
 *   with the back's.
 * - `side-hipped`: the gable's slopes, a hip at `placing.end` and a gable at
 *   the other.
 * - `skillion` (#1790): one slope at `pitchDegrees`, its eave toward
 *   `placing.front` at the walls' top and rising across the whole width; each
 *   end's wall a right triangle up to the high edge, and the high side's wall
 *   carried up to it. A gutter and a downpipe under the low eave alone.
 *
 * Returns its ridge, for the chimney and the dormers.
 */
function variantRoof(
  writing: Writing,
  rectangle: Rectangle,
  heights: readonly [eaves: number, floor: number],
  variant: Exclude<PlanRoofVariant, 'plain'>,
  pitchDegrees: number,
  placing: VariantPlacing,
  dress: RoofDress,
): Ridge {
  const { cx, cz, ux, uz, halfLong, halfShort } = rectangle;
  const [eaves, floor] = heights;
  const vx = -uz;
  const vz = ux;
  const thick = ROOF_THICKNESS_METRES;
  const radians = (degrees: number): number => (degrees * Math.PI) / 180;
  const corner = ([a, c, y]: Local): Vec => [cx + ux * a + vx * c, y, cz + uz * a + vz * c];
  const below = (p: Vec): Vec => [p[0], p[1] - thick, p[2]];
  const flip = (n: Vec): Vec => [-n[0], -n[1], -n[2]];
  const inMetres = (uv: Pair): Pair => [uv[0] * STOREY_METRES, uv[1] * STOREY_METRES];
  const slopeFace = plainIn(dress.roof);
  /** Out and up from a long side's slope, `side` toward `±v`. */
  const sideNormal = (side: number, pitch: number): Vec => [
    vx * side * Math.sin(pitch),
    Math.cos(pitch),
    vz * side * Math.sin(pitch),
  ];
  /** Out and up from a hip at `end`, toward `±u`. */
  const endNormal = (end: number, pitch: number): Vec => [
    ux * end * Math.sin(pitch),
    Math.cos(pitch),
    uz * end * Math.sin(pitch),
  ];
  /**
   * A flat slope, its corners in order round it: its top in `roof`, its soffit
   * under it in `trim`. Its `u` is along its eaves (`a` on a side, `c` on a
   * hip) and its `v` up it from `foot`, in storeys, and its facade's in metres.
   */
  const slope = (
    points: readonly Local[],
    normal: Vec,
    pitch: number,
    foot: number,
    onSide: boolean,
  ): void => {
    const corners = points.map(corner);
    const uvs = points.map(([a, c, y]): Pair => [
      (onSide ? a : c) / STOREY_METRES,
      (y - foot) / Math.sin(pitch) / STOREY_METRES,
    ]);
    for (let k = 1; k + 1 < corners.length; k += 1) {
      const tri: Three<Vec> = [corners[0] as Vec, corners[k] as Vec, corners[k + 1] as Vec];
      const uv: Three<Pair> = [uvs[0] as Pair, uvs[k] as Pair, uvs[k + 1] as Pair];
      triangle(writing.roof, tri, normal, uv, slopeFace, [
        inMetres(uv[0]),
        inMetres(uv[1]),
        inMetres(uv[2]),
      ]);
      triangle(
        writing.trim,
        [below(tri[0]), below(tri[1]), below(tri[2])],
        flip(normal),
        uv,
        PAINTED,
      );
    }
  };
  // An edge of the roof, `p` to `q` along its top: the fascia under it, facing `normal`.
  const fascia = (p: Vec, q: Vec, normal: Vec): void => {
    const width = Math.hypot(q[0] - p[0], q[2] - p[2]) / BAY_METRES;
    quad(
      writing.trim,
      [below(p), below(q), q, p],
      normal,
      [
        [0, 0],
        [width, 0],
        [width, thick / STOREY_METRES],
        [0, thick / STOREY_METRES],
      ],
      PAINTED,
    );
  };
  /** A gable end's wall at `end`: the polygon of `(c, y)` corners over the wall's top, as a fan. */
  const gable = (end: number, profile: readonly Pair[]): void => {
    const outward: Vec = [ux * end, 0, uz * end];
    const at = profile.map(([c, y]) => corner([halfLong * end, c, y]));
    const uvs = profile.map(([c, y]): Pair => [c / BAY_METRES, (y - floor) / STOREY_METRES]);
    for (let k = 1; k + 1 < at.length; k += 1) {
      const uv: Three<Pair> = [uvs[0] as Pair, uvs[k] as Pair, uvs[k + 1] as Pair];
      triangle(
        writing.wall,
        [at[0] as Vec, at[k] as Vec, at[k + 1] as Vec],
        outward,
        uv,
        plainIn(dress.gable),
        uv,
      );
    }
  };
  /** The fascias along a verge at `a`, through its `(c, y)` corners in turn. */
  const verge = (a: number, end: number, line: readonly Pair[]): void => {
    for (let k = 0; k + 1 < line.length; k += 1) {
      const [c0, y0] = line[k] as Pair;
      const [c1, y1] = line[k + 1] as Pair;
      fascia(corner([a, c0, y0]), corner([a, c1, y1]), [ux * end, 0, uz * end]);
    }
  };

  const overhang = dress.overhang ?? EAVES_OVERHANG_METRES;
  const out = halfShort + overhang;
  const pitch = radians(pitchDegrees);
  const tan = Math.tan(pitch);
  const gableReach = halfLong + VERGE_OVERHANG_METRES;
  // Each long side's eave height, `+v` then `−v`, and the eave line's ends along the axis.
  let eaveYs: Pair;
  let span: Pair = [-gableReach, gableReach];
  // Each long side's eave line out from the axis, `+v` then `−v`: a saltbox's front is nearer.
  let outs: Pair = [out, out];
  let ridge: Ridge;
  switch (variant) {
    case 'gambrel': {
      const lower = radians(GAMBREL.lowerDegrees);
      const upper = radians(GAMBREL.upperDegrees);
      const knee = halfShort * (1 - GAMBREL.lowerShare);
      const kneeY = eaves + (halfShort - knee) * Math.tan(lower);
      const top = kneeY + knee * Math.tan(upper);
      const eaveY = eaves - overhang * Math.tan(lower);
      const a = gableReach;
      for (const side of [1, -1]) {
        slope(
          [
            [-a, out * side, eaveY],
            [a, out * side, eaveY],
            [a, knee * side, kneeY],
            [-a, knee * side, kneeY],
          ],
          sideNormal(side, lower),
          lower,
          eaveY,
          true,
        );
        slope(
          [
            [-a, knee * side, kneeY],
            [a, knee * side, kneeY],
            [a, 0, top],
            [-a, 0, top],
          ],
          sideNormal(side, upper),
          upper,
          kneeY,
          true,
        );
        fascia(corner([-a, out * side, eaveY]), corner([a, out * side, eaveY]), [
          vx * side,
          0,
          vz * side,
        ]);
      }
      for (const end of [1, -1]) {
        gable(end, [
          [halfShort, eaves],
          [knee, kneeY],
          [0, top],
          [-knee, kneeY],
          [-halfShort, eaves],
        ]);
        verge(a * end, end, [
          [out, eaveY],
          [knee, kneeY],
          [0, top],
          [-knee, kneeY],
          [-out, eaveY],
        ]);
      }
      eaveYs = [eaveY, eaveY];
      ridge = { top, half: a };
      break;
    }
    case 'saltbox': {
      const offset = placing.front * SALTBOX.offset * halfShort;
      const top = eaves + (halfShort + SALTBOX.offset * halfShort) * tan;
      const front = Math.atan((top - eaves) / (halfShort - SALTBOX.offset * halfShort));
      const a = gableReach;
      // Both eaves level (owner, 2026-10-30): the back's overhang drops at the plan's pitch, and
      // the steeper front's is shortened to drop the same, so the two eave lines are one height.
      const eaveY = eaves - overhang * tan;
      const frontOut = halfShort + (overhang * tan) / Math.tan(front);
      const outOf = (side: number): number => (side === placing.front ? frontOut : out);
      for (const side of [1, -1]) {
        const its = side === placing.front ? front : pitch;
        const reach = outOf(side);
        slope(
          [
            [-a, reach * side, eaveY],
            [a, reach * side, eaveY],
            [a, offset, top],
            [-a, offset, top],
          ],
          sideNormal(side, its),
          its,
          eaveY,
          true,
        );
        fascia(corner([-a, reach * side, eaveY]), corner([a, reach * side, eaveY]), [
          vx * side,
          0,
          vz * side,
        ]);
      }
      for (const end of [1, -1]) {
        gable(end, [
          [halfShort, eaves],
          [offset, top],
          [-halfShort, eaves],
        ]);
        verge(a * end, end, [
          [outOf(1), eaveY],
          [offset, top],
          [-outOf(-1), eaveY],
        ]);
      }
      eaveYs = [eaveY, eaveY];
      outs = [outOf(1), outOf(-1)];
      ridge = { top, half: a, offset };
      break;
    }
    case 'half-hipped': {
      const top = eaves + halfShort * tan;
      const clip = HALF_HIP.share * halfShort;
      const clipY = eaves + (halfShort - clip) * tan;
      // The hip's foot out at the verge's line, below the gable's clipped top by the verge's drop.
      const a = gableReach;
      const footC = clip + VERGE_OVERHANG_METRES;
      const footY = clipY - VERGE_OVERHANG_METRES * tan;
      const ridgeEnd = halfLong - clip;
      const eaveY = eaves - overhang * tan;
      for (const side of [1, -1]) {
        slope(
          [
            [-a, out * side, eaveY],
            [a, out * side, eaveY],
            [a, footC * side, footY],
            [ridgeEnd, 0, top],
            [-ridgeEnd, 0, top],
            [-a, footC * side, footY],
          ],
          sideNormal(side, pitch),
          pitch,
          eaveY,
          true,
        );
        fascia(corner([-a, out * side, eaveY]), corner([a, out * side, eaveY]), [
          vx * side,
          0,
          vz * side,
        ]);
      }
      for (const end of [1, -1]) {
        slope(
          [
            [a * end, footC, footY],
            [a * end, -footC, footY],
            [ridgeEnd * end, 0, top],
          ],
          endNormal(end, pitch),
          pitch,
          footY,
          false,
        );
        fascia(corner([a * end, footC, footY]), corner([a * end, -footC, footY]), [
          ux * end,
          0,
          uz * end,
        ]);
        gable(end, [
          [halfShort, eaves],
          [clip, clipY],
          [-clip, clipY],
          [-halfShort, eaves],
        ]);
        verge(a * end, end, [
          [out, eaveY],
          [footC, footY],
        ]);
        verge(a * end, end, [
          [-footC, footY],
          [-out, eaveY],
        ]);
      }
      eaveYs = [eaveY, eaveY];
      ridge = { top, half: ridgeEnd };
      break;
    }
    case 'side-hipped': {
      const hip = placing.end;
      const top = eaves + halfShort * tan;
      const eaveY = eaves - overhang * tan;
      const gableA = -hip * gableReach;
      const hipA = hip * (halfLong + overhang);
      // The hip's ridge end: the hip rises at the slopes' pitch over the half-width.
      const ridgeEnd = hip * Math.max(0, halfLong - halfShort);
      for (const side of [1, -1]) {
        slope(
          [
            [gableA, out * side, eaveY],
            [hipA, out * side, eaveY],
            [ridgeEnd, 0, top],
            [gableA, 0, top],
          ],
          sideNormal(side, pitch),
          pitch,
          eaveY,
          true,
        );
        fascia(corner([gableA, out * side, eaveY]), corner([hipA, out * side, eaveY]), [
          vx * side,
          0,
          vz * side,
        ]);
      }
      slope(
        [
          [hipA, out, eaveY],
          [hipA, -out, eaveY],
          [ridgeEnd, 0, top],
        ],
        endNormal(hip, pitch),
        pitch,
        eaveY,
        false,
      );
      fascia(corner([hipA, out, eaveY]), corner([hipA, -out, eaveY]), [ux * hip, 0, uz * hip]);
      gable(-hip, [
        [halfShort, eaves],
        [0, top],
        [-halfShort, eaves],
      ]);
      verge(gableA, -hip, [
        [out, eaveY],
        [0, top],
        [-out, eaveY],
      ]);
      eaveYs = [eaveY, eaveY];
      span = [Math.min(gableA, hipA), Math.max(gableA, hipA)];
      ridge = { top, half: Math.abs(ridgeEnd) };
      break;
    }
    case 'skillion': {
      // #1790: `low` is the eave's side; the slope rises across the whole width to the other.
      const low = placing.front;
      const a = gableReach;
      const eaveY = eaves - overhang * tan;
      const wallTop = eaves + 2 * halfShort * tan;
      const highY = wallTop + overhang * tan;
      slope(
        [
          [-a, out * low, eaveY],
          [a, out * low, eaveY],
          [a, -out * low, highY],
          [-a, -out * low, highY],
        ],
        sideNormal(low, pitch),
        pitch,
        eaveY,
        true,
      );
      for (const side of [low, -low]) {
        const y = side === low ? eaveY : highY;
        fascia(corner([-a, out * side, y]), corner([a, out * side, y]), [vx * side, 0, vz * side]);
      }
      for (const end of [1, -1]) {
        gable(end, [
          [halfShort * low, eaves],
          [-halfShort * low, eaves],
          [-halfShort * low, wallTop],
        ]);
        verge(a * end, end, [
          [out * low, eaveY],
          [-out * low, highY],
        ]);
      }
      // The high side's wall, from the walls' top up to the slope's underside.
      const at = (along: number, y: number): Vec => corner([along, -halfShort * low, y]);
      const across = (y: number): number => (y - floor) / STOREY_METRES;
      const run = halfLong / BAY_METRES;
      const highUv: Four<Pair> = [
        [-run, across(eaves)],
        [run, across(eaves)],
        [run, across(wallTop)],
        [-run, across(wallTop)],
      ];
      quad(
        writing.wall,
        [at(-halfLong, eaves), at(halfLong, eaves), at(halfLong, wallTop), at(-halfLong, wallTop)],
        [-vx * low, 0, -vz * low],
        highUv,
        plainIn(dress.gable),
        highUv,
      );
      eaveYs = [eaveY, eaveY];
      ridge = { top: highY, half: a, offset: -out * low };
      break;
    }
  }
  if (dress.gutters !== undefined) {
    // As #1588 hangs them: a gutter under each long eave, a little under the roof's edge;
    // since #1790 under a skillion's one eave.
    const bottomOf = (side: number): number =>
      (side === 1 ? eaveYs[0] : eaveYs[1]) - GUTTER.below - GUTTER.depth;
    const reachOf = (side: number): number => (side === 1 ? outs[0] : outs[1]);
    for (const side of variant === 'skillion' ? [placing.front] : [1, -1]) {
      const bottom = bottomOf(side);
      const reach = reachOf(side);
      boxFaces(
        writing.trim,
        rectangle,
        side,
        [span, [reach, reach + GUTTER.width], [bottom, bottom + GUTTER.depth]],
        ['c+', 'y-', 'a+', 'a-'],
      );
    }
    const { end, ground } = dress.gutters;
    const side = variant === 'skillion' ? placing.front : dress.gutters.side;
    const bottom = bottomOf(side);
    const a = end * (halfLong - DOWNPIPE.fromCorner);
    const half = DOWNPIPE.size / 2;
    const pipe: Pair = [a - half, a + half];
    boxFaces(
      writing.trim,
      rectangle,
      side,
      [pipe, [halfShort, halfShort + DOWNPIPE.size], [ground, bottom]],
      ['c+', 'a+', 'a-'],
    );
    boxFaces(
      writing.trim,
      rectangle,
      side,
      [pipe, [halfShort, reachOf(side) + GUTTER.width / 2], [bottom - DOWNPIPE.size, bottom]],
      ['y-', 'a+', 'a-'],
    );
  }
  return ridge;
}

/**
 * Gabled dormers on the `side` slope of a pitched roof — #1588: `count` of
 * them (one in the middle, or two either side of it), each {@link DORMER}'s
 * size, standing from the slope a little inside the wall's line, at the
 * roof's own pitch, its ridge under the roof's. The front and the cheeks
 * (`dormer`) wear the walls' cladding, the front a sash window in it
 * ({@link FACADE_DORMER}); the roof (`dormer-roof`) the roof's. Returns how
 * many it built: none where the slope is too low for one under the ridge.
 */
function dormers(
  writing: Writing,
  rectangle: Rectangle,
  heights: readonly [eaves: number, floor: number],
  ridge: Ridge,
  pitchDegrees: number,
  placing: { readonly side: number; readonly count: number; readonly reach: number },
  styles: { readonly wall: Style; readonly roof: Style },
): number {
  const { cx, cz, ux, uz, halfShort } = rectangle;
  const { side, count } = placing;
  const [eaves, floor] = heights;
  const pitch = (pitchDegrees * Math.PI) / 180;
  const tan = Math.tan(pitch);
  const sin = Math.sin(pitch);
  const cos = Math.cos(pitch);
  const vx = -uz * side;
  const vz = ux * side;
  // `c` from the ridge's line toward the eaves; the slope is at `ridge.top − c·tan`.
  const at = (a: number, c: number, y: number): Vec => [
    cx + ux * a + vx * c,
    y,
    cz + uz * a + vz * c,
  ];
  const half = DORMER.width / 2;
  const front = halfShort - DORMER.setBack;
  const foot = ridge.top - front * tan;
  const head = foot + DORMER.front;
  const apex = head + half * tan;
  if (!(apex <= ridge.top - DORMER.belowRidge) || !(foot >= eaves)) return 0;
  const back = (ridge.top - head) / tan;
  const end = (ridge.top - apex) / tan;
  const places = count === 1 ? [0] : [-0.35 * placing.reach, 0.35 * placing.reach];
  const storeys = (y: number): number => (y - floor) / STOREY_METRES;
  const outward: Vec = [vx, 0, vz];
  for (const a0 of places) {
    const left = a0 - half;
    const right = a0 + half;
    // The front, a window in it, its `u, v` in metres.
    quad(
      writing.dormer,
      [
        at(left, front, foot),
        at(right, front, foot),
        at(right, front, head),
        at(left, front, head),
      ],
      outward,
      [
        [0, storeys(foot)],
        [DORMER.width / BAY_METRES, storeys(foot)],
        [DORMER.width / BAY_METRES, storeys(head)],
        [0, storeys(head)],
      ],
      {
        top: FACADE_DORMER,
        skip: -1,
        style: [styles.wall[0], styles.wall[1], DORMER.width, DORMER.front],
      },
      [
        [0, 0],
        [DORMER.width, 0],
        [DORMER.width, DORMER.front],
        [0, DORMER.front],
      ],
    );
    // Its gable over the front.
    const gableUv: Three<Pair> = [
      [0, storeys(head)],
      [DORMER.width / BAY_METRES, storeys(head)],
      [half / BAY_METRES, storeys(apex)],
    ];
    triangle(
      writing.dormer,
      [at(left, front, head), at(right, front, head), at(a0, front, apex)],
      outward,
      gableUv,
      plainIn(styles.wall),
      gableUv,
    );
    // Its cheeks, from the front back to where its eaves meet the slope.
    for (const [a, sign] of [
      [left, -1],
      [right, 1],
    ] as const) {
      const cheekUv: Three<Pair> = [
        [0, storeys(foot)],
        [0, storeys(head)],
        [(front - back) / BAY_METRES, storeys(head)],
      ];
      triangle(
        writing.dormer,
        [at(a, front, foot), at(a, front, head), at(a, back, head)],
        [ux * sign, 0, uz * sign],
        cheekUv,
        plainIn(styles.wall),
        cheekUv,
      );
    }
    // Its roof: two slopes from its eaves to its ridge, back to the main slope.
    const slopeLength = half / cos;
    for (const [eave, sign] of [
      [left, -1],
      [right, 1],
    ] as const) {
      const uv: Four<Pair> = [
        [front / STOREY_METRES, 0],
        [front / STOREY_METRES, slopeLength / STOREY_METRES],
        [end / STOREY_METRES, slopeLength / STOREY_METRES],
        [back / STOREY_METRES, 0],
      ];
      quad(
        writing['dormer-roof'],
        [at(eave, front, head), at(a0, front, apex), at(a0, end, apex), at(eave, back, head)],
        [ux * sign * sin, cos, uz * sign * sin],
        uv,
        plainIn(styles.roof),
        [
          [front, 0],
          [front, slopeLength],
          [end, slopeLength],
          [back, 0],
        ],
      );
    }
  }
  return places.length;
}

/**
 * A roof slope for a dormer to stand on — #1786: a point on the ridge's line
 * in the slope's middle, the way along its eaves (`a`), the way out and down
 * it (`c`), and how far the wall's line is from the ridge's. A long side's
 * slope, or a hip's end, whose slope is the sides' turned a right angle.
 */
interface SlopeFrame {
  readonly ox: number;
  readonly oz: number;
  readonly ax: number;
  readonly az: number;
  readonly cx: number;
  readonly cz: number;
  readonly run: number;
}

/**
 * One dormer of #1786's kinds on `frame`'s slope, in its middle, standing up
 * from the slope at the roof's pitch, under the ridge at `ridgeTop` by
 * {@link DORMER}'s `belowRidge`. The front (`dormer`) wears the walls'
 * cladding and a sash in it ({@link FACADE_DORMER}, laid out as #1588's is, by
 * the front's width and height), as do the cheeks; the roof (`dormer-roof`)
 * the roof's.
 *
 * - `hipped`: {@link DORMER}'s width, a {@link HIPPED_DORMER} front, and a
 *   roof at the roof's pitch, two slopes and a hip at its front.
 * - `shed`: a front as wide as {@link SHED_DORMER} admits, clear along the
 *   ridge of a chimney at {@link CHIMNEY_ALONG_RIDGE} of `reach`, under one
 *   slope from just under the ridge, {@link SHED_DORMER}'s `lessDegrees` lower
 *   than the roof's.
 *
 * A hipped dormer keeps off the chimney across the ridge: its roof's back is
 * at least {@link DORMER}'s `belowRidge` under the ridge, further from the
 * ridge's line than the chimney's half-breadth on every roof the Foursquare's
 * cue admits (`dormer-variants.test.ts` holds it over both towns). Returns how
 * many it built: none where it would not stand under the ridge and over the
 * eaves, or a shed's front would be too low for its sash.
 */
function dormerOf(
  writing: Writing,
  frame: SlopeFrame,
  heights: readonly [eaves: number, floor: number],
  ridgeTop: number,
  pitchDegrees: number,
  placing: { readonly kind: Exclude<DormerKind, 'gabled'>; readonly reach: number },
  styles: { readonly wall: Style; readonly roof: Style },
): number {
  const { ox, oz, ax, az, cx, cz, run } = frame;
  const [eaves, floor] = heights;
  const pitch = (pitchDegrees * Math.PI) / 180;
  const tan = Math.tan(pitch);
  const at = (a: number, c: number, y: number): Vec => [
    ox + ax * a + cx * c,
    y,
    oz + az * a + cz * c,
  ];
  const storeys = (y: number): number => (y - floor) / STOREY_METRES;
  const outward: Vec = [cx, 0, cz];
  /** The front, from `foot` to `head`, `width` wide: a sash in it. */
  const frontFace = (front: number, width: number, foot: number, head: number): void => {
    const half = width / 2;
    const tall = head - foot;
    quad(
      writing.dormer,
      [
        at(-half, front, foot),
        at(half, front, foot),
        at(half, front, head),
        at(-half, front, head),
      ],
      outward,
      [
        [0, storeys(foot)],
        [width / BAY_METRES, storeys(foot)],
        [width / BAY_METRES, storeys(head)],
        [0, storeys(head)],
      ],
      { top: FACADE_DORMER, skip: -1, style: [styles.wall[0], styles.wall[1], width, tall] },
      [
        [0, 0],
        [width, 0],
        [width, tall],
        [0, tall],
      ],
    );
  };
  /** A cheek at `a`, from the front's foot and head back to `(back, top)`, where it meets the slope. */
  const cheek = (
    a: number,
    sign: number,
    front: number,
    foot: number,
    head: number,
    back: number,
    top: number,
  ): void => {
    const uv: Three<Pair> = [
      [0, storeys(foot)],
      [0, storeys(head)],
      [(front - back) / BAY_METRES, storeys(top)],
    ];
    triangle(
      writing.dormer,
      [at(a, front, foot), at(a, front, head), at(a, back, top)],
      [ax * sign, 0, az * sign],
      uv,
      plainIn(styles.wall),
      uv,
    );
  };
  if (placing.kind === 'hipped') {
    const half = DORMER.width / 2;
    const front = run - DORMER.setBack;
    const foot = ridgeTop - front * tan;
    const head = foot + HIPPED_DORMER.front;
    const apex = head + half * tan;
    if (!(apex <= ridgeTop - DORMER.belowRidge) || !(foot >= eaves)) return 0;
    const back = (ridgeTop - head) / tan;
    const end = (ridgeTop - apex) / tan;
    // Its ridge from where its front hip meets it back to the slope.
    const ridgeFront = Math.max(end, front - half);
    frontFace(front, DORMER.width, foot, head);
    cheek(-half, -1, front, foot, head, back, head);
    cheek(half, 1, front, foot, head, back, head);
    const sin = Math.sin(pitch);
    const cos = Math.cos(pitch);
    const slopeLength = half / cos;
    for (const [eave, sign] of [
      [-half, -1],
      [half, 1],
    ] as const) {
      const uv: Four<Pair> = [
        [front / STOREY_METRES, 0],
        [ridgeFront / STOREY_METRES, slopeLength / STOREY_METRES],
        [end / STOREY_METRES, slopeLength / STOREY_METRES],
        [back / STOREY_METRES, 0],
      ];
      quad(
        writing['dormer-roof'],
        [at(eave, front, head), at(0, ridgeFront, apex), at(0, end, apex), at(eave, back, head)],
        [ax * sign * sin, cos, az * sign * sin],
        uv,
        plainIn(styles.roof),
        [
          [front, 0],
          [ridgeFront, slopeLength],
          [end, slopeLength],
          [back, 0],
        ],
      );
    }
    // Its front's hip, out over the front at the same pitch.
    const hipUv: Three<Pair> = [
      [-half / STOREY_METRES, 0],
      [half / STOREY_METRES, 0],
      [0, slopeLength / STOREY_METRES],
    ];
    triangle(
      writing['dormer-roof'],
      [at(-half, front, head), at(half, front, head), at(0, ridgeFront, apex)],
      [cx * sin, cos, cz * sin],
      hipUv,
      plainIn(styles.roof),
      [
        [-half, 0],
        [half, 0],
        [0, slopeLength],
      ],
    );
    return 1;
  }
  // A shed: its roof from just under the ridge, out over its front at a lower pitch.
  const shed = ((pitchDegrees - SHED_DORMER.lessDegrees) * Math.PI) / 180;
  const top = ridgeTop - DORMER.belowRidge;
  const back = DORMER.belowRidge / tan;
  const front = run - SHED_DORMER.setBack;
  const foot = ridgeTop - front * tan;
  const head = top - (front - back) * Math.tan(shed);
  const width = Math.min(
    SHED_DORMER.width,
    2 * (CHIMNEY_ALONG_RIDGE * placing.reach - CHIMNEY.along / 2 - SHED_DORMER.clear),
  );
  if (head - foot < SHED_DORMER.leastFront || foot < eaves - 1e-9 || width < DORMER.width) return 0;
  const half = width / 2;
  frontFace(front, width, foot, head);
  cheek(-half, -1, front, foot, head, back, top);
  cheek(half, 1, front, foot, head, back, top);
  const length = (front - back) / Math.cos(shed);
  quad(
    writing['dormer-roof'],
    [at(-half, front, head), at(half, front, head), at(half, back, top), at(-half, back, top)],
    [cx * Math.sin(shed), Math.cos(shed), cz * Math.sin(shed)],
    [
      [-half / STOREY_METRES, 0],
      [half / STOREY_METRES, 0],
      [half / STOREY_METRES, length / STOREY_METRES],
      [-half / STOREY_METRES, length / STOREY_METRES],
    ],
    plainIn(styles.roof),
    [
      [-half, 0],
      [half, 0],
      [half, length],
      [-half, length],
    ],
  );
  return 1;
}

/** The outer ring's edge a front door goes on, and how far its middle is from the road. */
interface DoorEdge {
  readonly edge: number;
  readonly distance: number;
  /** The edge's length, so a canopy is only put where it fits between the corners. */
  readonly length: number;
}

/**
 * The outer ring's edge whose middle is nearest the road and is wide enough
 * for a door in its surround ({@link DOOR_FACE}); none where no edge is.
 */
function doorEdgeOf(
  ring: Ring,
  road: RoadSquare,
  party: readonly PartyWall[] = NO_PARTY_WALLS,
): DoorEdge | undefined {
  const n = ring.length / 2;
  const beside: BesideTheRoad = { along: 0, lateral: 0, distance: 0 };
  let best = -1;
  let bestLength = 0;
  let nearest = Number.POSITIVE_INFINITY;
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    const ax = ring[i * 2] as number;
    const az = ring[i * 2 + 1] as number;
    const bx = ring[j * 2] as number;
    const bz = ring[j * 2 + 1] as number;
    const length = Math.hypot(bx - ax, bz - az);
    if (length < DOOR_FACE.width + 0.4) continue;
    // #1635: never on a party wall.
    if (party.some((wall) => wall.edge === i)) continue;
    if (!nearestInRoadSquare(road, (ax + bx) / 2, (az + bz) / 2, beside)) continue;
    if (beside.distance < nearest) {
      nearest = beside.distance;
      best = i;
      bestLength = length;
    }
  }
  return best < 0 ? undefined : { edge: best, distance: nearest, length: bestLength };
}

/** The middle of a ring's edge, its direction along, and its outward normal. */
interface EdgeFrame {
  readonly mx: number;
  readonly mz: number;
  readonly ex: number;
  readonly ez: number;
  readonly nx: number;
  readonly nz: number;
}

function edgeFrameOf(ring: Ring, edge: number): EdgeFrame {
  const n = ring.length / 2;
  const j = (edge + 1) % n;
  const ax = ring[edge * 2] as number;
  const az = ring[edge * 2 + 1] as number;
  const bx = ring[j * 2] as number;
  const bz = ring[j * 2 + 1] as number;
  const length = Math.hypot(bx - ax, bz - az);
  const outward = signedArea(ring) > 0 ? 1 : -1;
  const ex = (bx - ax) / length;
  const ez = (bz - az) / length;
  return { mx: (ax + bx) / 2, mz: (az + bz) / 2, ex, ez, nx: ez * outward, nz: -ex * outward };
}

/**
 * The front door — `buildings.ts` §`DOOR`'s leaf in a painted surround
 * ({@link DOOR_FACE}, #1581) — on the middle of its edge, standing on `floor`,
 * a little proud of the wall. The shader draws the leaf and the surround;
 * since #1590 a shop's (`style`, {@link STYLE_COMMERCIAL}) a glazed leaf in a
 * recess. Since #1791 a `plain` door — a civic block's, a shed's — is the same
 * quad as a painted face ({@link FACADE_PAINT}): the leaf in the door's paint
 * with no surround and no fanlight, and, since only a door's face
 * ({@link FACADE_DOOR}) wears #1626's wreath, none in the winter lights.
 */
function door(
  into: TriangleFloats,
  at: EdgeFrame,
  floor: number,
  style: Style = NO_STYLE,
  plain = false,
): void {
  const { ex, ez, nx, nz } = at;
  const mx = at.mx + nx * DOOR_PROUD_METRES;
  const mz = at.mz + nz * DOOR_PROUD_METRES;
  const half = DOOR_FACE.width / 2;
  const unit: Four<Pair> = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ];
  quad(
    into,
    [
      [mx - ex * half, floor, mz - ez * half],
      [mx + ex * half, floor, mz + ez * half],
      [mx + ex * half, floor + DOOR_FACE.height, mz + ez * half],
      [mx - ex * half, floor + DOOR_FACE.height, mz - ez * half],
    ],
    [nx, 0, nz],
    plain ? UNMAPPED : unit,
    plain ? PAINTED : { top: FACADE_DOOR, skip: -1, style },
    plain ? NO_FACADE : unit,
  );
}

/** A shop's front, decided — #1590: its width and height on its wall, and its awning's depth, or 0. */
interface ShopPlan {
  readonly width: number;
  readonly height: number;
  /** The sign band's height, or 0 where there is no room under the eaves for one. */
  readonly sign: number;
  readonly signPaint: number;
  readonly awning: number;
  readonly awningPaint: number;
  readonly striped: boolean;
}

/**
 * A shop's front on the edge `at`, standing on `floor` — #1590: the shop
 * front's face over the ground storey ({@link FACADE_SHOPFRONT}), the sign
 * band's over it ({@link FACADE_SIGN}), and with `shop.awning` an awning
 * between them ({@link FACADE_AWNING}): its canvas and the canvas's
 * underside, its valance either side, and a cheek at either end. Every face's
 * `u, v` are metres; the shader paints all of it.
 */
function shopFront(into: TriangleFloats, at: EdgeFrame, floor: number, shop: ShopPlan): void {
  const { ex, ez, nx, nz } = at;
  const point = (a: number, n: number, y: number): Vec => [
    at.mx + ex * a + nx * n,
    y,
    at.mz + ez * a + nz * n,
  ];
  const out: Vec = [nx, 0, nz];
  const half = shop.width / 2;
  const metres = (w: number, h: number): Four<Pair> => [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ];
  quad(
    into,
    [
      point(-half, SHOP_FRONT_PLACE.proud, floor),
      point(half, SHOP_FRONT_PLACE.proud, floor),
      point(half, SHOP_FRONT_PLACE.proud, floor + shop.height),
      point(-half, SHOP_FRONT_PLACE.proud, floor + shop.height),
    ],
    out,
    UNMAPPED,
    {
      top: FACADE_SHOPFRONT,
      // #1679: the awning's depth over it, so that the shader draws its shadow.
      skip: shop.awning,
      style: [CLAD_PHOTOGRAPH, STYLE_COMMERCIAL, shop.width, shop.height],
    },
    metres(shop.width, shop.height),
  );
  if (shop.sign > 0) {
    const bottom = floor + shop.height + SIGN_BAND.gap;
    quad(
      into,
      [
        point(-half, SIGN_BAND.proud, bottom),
        point(half, SIGN_BAND.proud, bottom),
        point(half, SIGN_BAND.proud, bottom + shop.sign),
        point(-half, SIGN_BAND.proud, bottom + shop.sign),
      ],
      out,
      UNMAPPED,
      {
        top: FACADE_SIGN,
        skip: -1,
        style: [CLAD_PHOTOGRAPH, shop.signPaint, shop.width, shop.sign],
      },
      metres(shop.width, shop.sign),
    );
  }
  if (shop.awning > 0) {
    const a0 = -half + AWNING.inset;
    const a1 = half - AWNING.inset;
    const length = a1 - a0;
    const top = floor + shop.height;
    const low = top - AWNING.drop;
    const d = shop.awning;
    const slope = Math.hypot(d, AWNING.drop);
    const face: Face = {
      top: FACADE_AWNING,
      skip: -1,
      style: [CLAD_PHOTOGRAPH, shop.striped ? 1 : 0, length, shop.awningPaint],
    };
    const up: Vec = [nx * (AWNING.drop / slope), d / slope, nz * (AWNING.drop / slope)];
    const corners: Four<Vec> = [
      point(a0, d, low),
      point(a1, d, low),
      point(a1, 0, top),
      point(a0, 0, top),
    ];
    const canvas: Four<Pair> = [
      [0, slope],
      [length, slope],
      [length, 0],
      [0, 0],
    ];
    quad(into, corners, up, UNMAPPED, face, canvas);
    quad(into, corners, [-up[0], -up[1], -up[2]], UNMAPPED, face, canvas);
    // The valance: a strip hanging from the outer edge, seen from either side.
    const valance: Four<Vec> = [
      point(a0, d, low - AWNING.valance),
      point(a1, d, low - AWNING.valance),
      point(a1, d, low),
      point(a0, d, low),
    ];
    const hanging: Four<Pair> = [
      [0, slope + AWNING.valance],
      [length, slope + AWNING.valance],
      [length, slope],
      [0, slope],
    ];
    quad(into, valance, out, UNMAPPED, face, hanging);
    quad(into, valance, [-nx, 0, -nz], UNMAPPED, face, hanging);
    // A cheek at either end, under the canvas.
    for (const [a, sign] of [
      [a0, -1],
      [a1, 1],
    ] as const) {
      triangle(
        into,
        [point(a, 0, top), point(a, d, low), point(a, 0, low)],
        [ex * sign, 0, ez * sign],
        [AT_NOUGHT, AT_NOUGHT, AT_NOUGHT],
        face,
        [
          [0, 0],
          [0, slope],
          [0, AWNING.drop],
        ],
      );
    }
  }
}

/**
 * A commercial roof's cornice along the top of its parapet, round the outer
 * ring — #1590, {@link CORNICE}'s size, painted (`trim`): along each wall a
 * front {@link CORNICE}'s projection out, a soffit under it back to the
 * wall, and a cap over it and the parapet's top. Its corners are mitred, the
 * projection taken along each corner's bisector. Since #1635 a terraced
 * roof's too, and not along a party wall but above a lower neighbour
 * ({@link partyFaceFrom}): there the row's cornice runs on.
 */
function cornice(
  into: TriangleFloats,
  ring: Ring,
  top: number,
  party: { readonly walls: readonly PartyWall[]; readonly eaves: number } = {
    walls: NO_PARTY_WALLS,
    eaves: 0,
  },
): void {
  const n = ring.length / 2;
  const outward = signedArea(ring) > 0 ? 1 : -1;
  const normals: Pair[] = [];
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    const dx = (ring[j * 2] as number) - (ring[i * 2] as number);
    const dz = (ring[j * 2 + 1] as number) - (ring[i * 2 + 1] as number);
    const length = Math.hypot(dx, dz);
    normals.push(length > 1e-6 ? [(dz / length) * outward, (-dx / length) * outward] : [0, 0]);
  }
  // Each corner's projected point: along the bisector of its two walls' normals.
  const outer: Pair[] = [];
  for (let i = 0; i < n; i += 1) {
    const [ax, az] = normals[(i + n - 1) % n] as Pair;
    const [bx, bz] = normals[i] as Pair;
    const scale = CORNICE.projection / Math.max(0.3, 1 + ax * bx + az * bz);
    outer.push([
      (ring[i * 2] as number) + (ax + bx) * scale,
      (ring[i * 2 + 1] as number) + (az + bz) * scale,
    ]);
  }
  const bottom = top - CORNICE.depth;
  const cap = top + CORNICE.cap;
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    const [nx, nz] = normals[i] as Pair;
    if (nx === 0 && nz === 0) continue;
    const a: Pair = [ring[i * 2] as number, ring[i * 2 + 1] as number];
    const b: Pair = [ring[j * 2] as number, ring[j * 2 + 1] as number];
    const a1 = outer[i] as Pair;
    const b1 = outer[j] as Pair;
    const shared = party.walls.filter((wall) => wall.edge === i);
    if (shared.length === 0) {
      cornicePiece(into, [a, b, a1, b1], [nx, nz], [bottom, cap]);
      continue;
    }
    // #1635: in pieces, each end's inner and outer points a share of the way along.
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const lerp = (p: Pair, q: Pair, t: number): Pair => [
      p[0] + (q[0] - p[0]) * t,
      p[1] + (q[1] - p[1]) * t,
    ];
    for (const [s0, s1, wall] of edgePieces(length, shared)) {
      if (wall !== undefined && partyFaceFrom(wall, party.eaves, -Infinity, top) === undefined) {
        continue;
      }
      const t0 = s0 / length;
      const t1 = s1 / length;
      cornicePiece(
        into,
        [lerp(a, b, t0), lerp(a, b, t1), lerp(a1, b1, t0), lerp(a1, b1, t1)],
        [nx, nz],
        [bottom, cap],
      );
    }
  }
}

/**
 * One stretch of {@link cornice}: from the wall's `a` to `b`, out to `a1` and
 * `b1`, facing `normal`, from `bottom` to `cap`.
 */
function cornicePiece(
  into: TriangleFloats,
  points: Four<Pair>,
  normal: Pair,
  heights: readonly [bottom: number, cap: number],
): void {
  const [a, b, a1, b1] = points;
  const [nx, nz] = normal;
  const [bottom, cap] = heights;
  const at = (p: Pair, y: number): Vec => [p[0], y, p[1]];
  quad(
    into,
    [at(a1, bottom), at(b1, bottom), at(b1, cap), at(a1, cap)],
    [nx, 0, nz],
    UNMAPPED,
    PAINTED,
  );
  quad(
    into,
    [at(a, bottom), at(b, bottom), at(b1, bottom), at(a1, bottom)],
    [0, -1, 0],
    UNMAPPED,
    PAINTED,
  );
  quad(into, [at(a1, cap), at(b1, cap), at(b, cap), at(a, cap)], [0, 1, 0], UNMAPPED, PAINTED);
}

/** How far a canopy's underside is above the top of the door's surround: **0.1 m**. */
const PORCH_ABOVE_DOOR_METRES = 0.1;

/**
 * A canopy over the front door, {@link PORCH}'s size, and with `posts` the two
 * posts it stands on — #1581, painted (`trim`).
 */
function porch(into: TriangleFloats, at: EdgeFrame, floor: number, posts: boolean): void {
  const bottom = floor + DOOR_FACE.height + PORCH_ABOVE_DOOR_METRES;
  const top = bottom + PORCH.thickness;
  const axis: Pair = [at.ex, at.ez];
  const out = PORCH.depth / 2;
  box(
    into,
    [at.mx + at.nx * out, at.mz + at.nz * out],
    axis,
    [PORCH.width / 2, out],
    [bottom, top, floor],
    PAINTED,
    { top: true, bottom: true },
  );
  if (!posts) return;
  const halfPost = PORCH.post / 2;
  const outward = PORCH.depth - halfPost;
  for (const end of [1, -1]) {
    const along = end * (PORCH.width / 2 - halfPost);
    box(
      into,
      [at.mx + at.ex * along + at.nx * outward, at.mz + at.ez * along + at.nz * outward],
      axis,
      [halfPost, halfPost],
      [floor, bottom, floor],
      PAINTED,
      { top: false, bottom: false },
    );
  }
}

/**
 * Where a front porch's roof may meet its wall at the most — #1589: under
 * the eaves, and on a house of more than one storey under the next storey's
 * floor, so that it is tied below the upstairs windows. Under a pitched roof
 * it is below the gutter's foot (`GUTTER`), so it passes under the gutter
 * and the soffit; under a flat roof, below the roof itself.
 */
export function porchWallTopOf(
  floor: number,
  eaves: number,
  roof: FootprintRoof,
  pitchDegrees: number,
  overhang = EAVES_OVERHANG_METRES,
): number {
  const storey = floor + STOREY_METRES - 0.05;
  if (roof === 'flat') return Math.min(storey, eaves - 0.15);
  // #1784: an archetype's own overhang drops its eaves further, or less.
  const eaveY = eaves - overhang * Math.tan((pitchDegrees * Math.PI) / 180);
  return Math.min(storey, eaveY - GUTTER.below - GUTTER.depth - 0.03);
}

/** What {@link frontPorchOf} reads of a house besides its seeded draws. */
export interface PorchSite {
  /** The front edge's length, and the garage's bay along it where there is one. */
  readonly length: number;
  readonly garage?: { readonly along: number; readonly width: number };
  readonly floor: number;
  /** Where the roof may meet the wall at the most. @see porchWallTopOf */
  readonly wallTop: number;
  /** The drawn ground at `(a, n)` in the porch's frame. */
  readonly groundAt: (a: number, n: number) => number;
  /** The lowest drawn ground under the house, which the deck's skirt reaches below. */
  readonly lowest: number;
  /** Whether a ring of `(a, n)` corners in the porch's frame is clear of the road, every footprint, and every porch and driveway placed. */
  readonly clear: (corners: readonly (readonly [number, number])[]) => boolean;
  /**
   * #1784: an archetype's full-width porch — the whole wall less its end
   * margins and a garage's bay, on four posts — rather than the seeded width.
   * A front too narrow for four posts, with steps in the middle bay, has no porch.
   */
  readonly full?: boolean;
}

/** A front porch's seeded draws, each in `[0, 1)`. */
export interface PorchDraws {
  readonly width: number;
  readonly depth: number;
  readonly posts: number;
  readonly side: number;
  readonly roof: number;
}

/**
 * The ground a front porch takes — #1589: its deck, its roof's overhang and
 * its steps, as `(a, n)` corners in its frame, from just off the wall.
 */
export function porchRingOf(
  spec: Pick<PorchSpec, 'from' | 'to' | 'depth' | 'steps'>,
): readonly (readonly [number, number])[] {
  const { overhang } = FRONT_PORCH;
  const reach = porchReachOf(spec);
  return [
    [spec.from - overhang, 0.05],
    [spec.to + overhang, 0.05],
    [spec.to + overhang, reach],
    [spec.from - overhang, reach],
  ];
}

/**
 * A house's front porch, or none — #1589. Its span along the wall
 * (`porch.ts` §`porchSpanOf`) keeps {@link FRONT_PORCH}'s `endMargin` from
 * either end and from a garage's bay. Its depth is seeded and **shortened**
 * by `shorten` at a time while the porch, its roof's overhang and its steps
 * would come within the road's clearance, onto any footprint, or (#1601)
 * onto a porch or a driveway already placed (`site.clear`, its ring
 * {@link porchRingOf}), and the porch is **dropped** where even `leastDepth`
 * would. It is dropped too where its roof cannot be tied under the eaves
 * with headroom under its header (`porchPitchOf`), or the ground is too far
 * below its deck for three steps (`porchStepsOf`).
 */
export function frontPorchOf(site: PorchSite, draws: PorchDraws): PorchSpec | undefined {
  const { endMargin, width, depth: depthRange, shorten, leastDepth } = FRONT_PORCH;
  let left = site.length / 2 - endMargin;
  let right = site.length / 2 - endMargin;
  if (site.garage !== undefined) {
    const { along, width: bay } = site.garage;
    if (along > 0) right = Math.min(right, along - bay / 2 - endMargin);
    else left = Math.min(left, -along - bay / 2 - endMargin);
  }
  const span =
    site.full === true
      ? fullPorchSpanOf({ left, right })
      : porchSpanOf(
          { left, right },
          width.least + (width.most - width.least) * draws.width,
          draws.posts < FRONT_PORCH.fourPostShare,
          draws.side < 0.5 ? 1 : -1,
        );
  if (span === undefined) return undefined;
  const { stepsAt } = span;
  for (
    let depth = depthRange.least + (depthRange.most - depthRange.least) * draws.depth;
    depth >= leastDepth - 1e-9;
    depth -= shorten
  ) {
    const foot = site.groundAt(stepsAt, depth + 2 * FRONT_PORCH.step.tread);
    const steps = porchStepsOf(site.floor - foot);
    if (steps === undefined) return undefined;
    if (!site.clear(porchRingOf({ ...span, depth, steps }))) continue;
    const hip = draws.roof < FRONT_PORCH.hipShare && hipFits(span.to - span.from, depth);
    const roof = hip ? 'hip' : 'shed';
    const pitchDegrees = porchPitchOf(
      site.floor,
      site.wallTop,
      depth,
      FRONT_PORCH.pitchDegrees[roof],
    );
    if (pitchDegrees === undefined) return undefined;
    return {
      ...span,
      depth,
      floor: site.floor,
      ground: foot,
      footing: Math.min(foot, site.lowest) - FOUNDATION_METRES / 2,
      wallY: site.wallTop,
      roof,
      pitchDegrees,
      steps,
    };
  }
  return undefined;
}

/**
 * A front porch's pieces into `writing` on the front edge `at` — #1589: its
 * roof `porch-roof` in the roof's `roofStyle`, the shingles' courses up its
 * slope in metres; its railing `porch` with {@link FACADE_RAILING}'s
 * pattern; its steps and its fascia `porch-trim`; and the rest `porch`, painted.
 */
function frontPorch(
  writing: Pick<Writing, 'porch' | 'porch-roof' | 'porch-trim'>,
  at: EdgeFrame,
  spec: PorchSpec,
  roofStyle: Style,
): void {
  const { mx, mz, ex, ez, nx, nz } = at;
  const world = (p: PorchPoint): Vec => [
    mx + ex * p[0] + nx * p[1],
    p[2],
    mz + ez * p[0] + nz * p[1],
  ];
  const direction = (p: PorchPoint): Vec => [ex * p[0] + nx * p[1], p[2], ez * p[0] + nz * p[1]];
  const sinPitch = Math.sin((spec.pitchDegrees * Math.PI) / 180);
  const draw = (
    into: TriangleFloats,
    piece: PorchPiece,
    face: Face,
    facade: readonly Pair[],
    uv: readonly Pair[],
  ): void => {
    const corners = piece.corners.map(world);
    const normal = direction(piece.normal);
    if (corners.length === 4) {
      quad(
        into,
        corners as unknown as Four<Vec>,
        normal,
        uv as Four<Pair>,
        face,
        facade as Four<Pair>,
      );
    } else {
      triangle(
        into,
        corners as unknown as Three<Vec>,
        normal,
        uv as Three<Pair>,
        face,
        facade as Three<Pair>,
      );
    }
  };
  const nought = (piece: PorchPiece): Pair[] => piece.corners.map((): Pair => AT_NOUGHT);
  for (const piece of porchPieces(spec)) {
    switch (piece.part) {
      case 'roof': {
        // Along its eaves and up its slope, in metres: a hip's end runs out from the wall.
        const low = Math.min(...piece.corners.map((p) => p[2]));
        const across = Math.abs(piece.normal[0]) > Math.abs(piece.normal[1]) ? 1 : 0;
        const metres = piece.corners.map((p): Pair => [p[across], (p[2] - low) / sinPitch]);
        const uv = metres.map((m): Pair => [m[0] / BAY_METRES, m[1] / STOREY_METRES]);
        draw(writing['porch-roof'], piece, plainIn(roofStyle), metres, uv);
        break;
      }
      case 'railing': {
        const { length, height } = piece.railing ?? { length: 0, height: 0 };
        draw(
          writing.porch,
          piece,
          { top: FACADE_RAILING, skip: -1, style: [CLAD_PHOTOGRAPH, 0, length, height] },
          [
            [0, 0],
            [length, 0],
            [length, height],
            [0, height],
          ],
          nought(piece),
        );
        break;
      }
      case 'step':
      case 'fascia':
        draw(writing['porch-trim'], piece, PAINTED, nought(piece), nought(piece));
        break;
      default:
        draw(writing.porch, piece, PAINTED, nought(piece), nought(piece));
    }
  }
}

/**
 * A garage's door — #1588: over the whole of a front's bay, `along` from the
 * edge's middle and `width` wide, a little proud of the wall, from the ground
 * in front of it to {@link GARAGE}'s reach above the floor, so that it covers
 * the ground storey's window in that bay. The shader draws its panelled leaf
 * and its surround ({@link FACADE_GARAGE}); its `u, v` are metres.
 */
function garageDoor(
  into: TriangleFloats,
  at: EdgeFrame,
  along: number,
  width: number,
  heights: readonly [ground: number, floor: number],
): void {
  const { ex, ez, nx, nz } = at;
  const [ground, floor] = heights;
  const mx = at.mx + ex * along + nx * DOOR_PROUD_METRES;
  const mz = at.mz + ez * along + nz * DOOR_PROUD_METRES;
  const half = width / 2;
  const top = floor + GARAGE.reach;
  const height = top - ground;
  quad(
    into,
    [
      [mx - ex * half, ground, mz - ez * half],
      [mx + ex * half, ground, mz + ez * half],
      [mx + ex * half, top, mz + ez * half],
      [mx - ex * half, top, mz - ez * half],
    ],
    [nx, 0, nz],
    UNMAPPED,
    { top: FACADE_GARAGE, skip: -1, style: [CLAD_PHOTOGRAPH, 0, width, GARAGE.leaf] },
    [
      [0, 0],
      [width, 0],
      [width, height],
      [0, height],
    ],
  );
}

/** A driveway, planned: where it starts, which way it runs, how wide and how long. */
interface DrivewayPlan {
  readonly x: number;
  readonly z: number;
  /** Out from the wall, unit. */
  readonly nx: number;
  readonly nz: number;
  /** Along the wall, unit. */
  readonly ex: number;
  readonly ez: number;
  readonly width: number;
  readonly length: number;
}

/** A driveway's outline, its four corners round it. */
function drivewayRing(plan: DrivewayPlan): Ring {
  const { x, z, nx, nz, ex, ez, width, length } = plan;
  const h = width / 2;
  return Float32Array.of(
    x - ex * h,
    z - ez * h,
    x + ex * h,
    z + ez * h,
    x + ex * h + nx * length,
    z + ez * h + nz * length,
    x - ex * h + nx * length,
    z - ez * h + nz * length,
  );
}

/**
 * A driveway's paving — #1588: a strip `plan.length` long from the garage,
 * laid {@link DRIVEWAY}'s lift above the drawn ground in pieces no longer
 * than its `piece`, each corner on the ground beneath it, so it follows a
 * slope rather than floating over it or sinking into it. The shader paints
 * it ({@link CLAD_PAVING}); its `u, v` are metres across and along.
 */
function drivewayPaving(
  into: TriangleFloats,
  plan: DrivewayPlan,
  groundAt: (x: number, z: number) => number,
): void {
  const { x, z, nx, nz, ex, ez, width, length } = plan;
  const pieces = Math.max(1, Math.ceil(length / DRIVEWAY.piece));
  const h = width / 2;
  const at = (t: number, side: number): Vec => {
    const px = x + nx * t + ex * h * side;
    const pz = z + nz * t + ez * h * side;
    return [px, groundAt(px, pz) + DRIVEWAY.lift, pz];
  };
  const face = plainIn([CLAD_PAVING, 0, width, -1]);
  for (let piece = 0; piece < pieces; piece += 1) {
    const t0 = (length * piece) / pieces;
    const t1 = (length * (piece + 1)) / pieces;
    quad(into, [at(t0, -1), at(t0, 1), at(t1, 1), at(t1, -1)], [0, 1, 0], UNMAPPED, face, [
      [0, t0],
      [width, t0],
      [width, t1],
      [0, t1],
    ]);
  }
}

/** The side of a cell of {@link RingGrid}: **32 m**. */
const RING_CELL_METRES = 32;

/**
 * Every footprint of a corridor in a grid — #1588, so a driveway can be kept
 * off every other building, planned or not. Since #1601 also every porch and
 * driveway placed so far, {@link RingGrid.add}ed as each plan is made.
 */
export class RingGrid {
  readonly #rings: Ring[] = [];
  readonly #cells = new Map<number, number[]>();

  constructor(rings: readonly Ring[]) {
    for (const ring of rings) this.add(ring);
  }

  /** Adds `ring`, as the next index. */
  add(ring: Ring): void {
    const index = this.#rings.length;
    this.#rings.push(ring);
    const [minX, maxX, minZ, maxZ] = boundsOf(ring);
    for (
      let ix = Math.floor(minX / RING_CELL_METRES);
      ix <= Math.floor(maxX / RING_CELL_METRES);
      ix += 1
    ) {
      for (
        let iz = Math.floor(minZ / RING_CELL_METRES);
        iz <= Math.floor(maxZ / RING_CELL_METRES);
        iz += 1
      ) {
        const key = (ix + 0x8000) * 0x1_0000 + (iz + 0x8000);
        const list = this.#cells.get(key);
        if (list === undefined) this.#cells.set(key, [index]);
        else list.push(index);
      }
    }
  }

  /** Whether `quad` (four corners) meets any ring but the `own`th. */
  meets(quad: Ring, own: number): boolean {
    const [minX, maxX, minZ, maxZ] = boundsOf(quad);
    const seen = new Set<number>();
    for (
      let ix = Math.floor(minX / RING_CELL_METRES);
      ix <= Math.floor(maxX / RING_CELL_METRES);
      ix += 1
    ) {
      for (
        let iz = Math.floor(minZ / RING_CELL_METRES);
        iz <= Math.floor(maxZ / RING_CELL_METRES);
        iz += 1
      ) {
        for (const index of this.#cells.get((ix + 0x8000) * 0x1_0000 + (iz + 0x8000)) ?? []) {
          if (index === own || seen.has(index)) continue;
          seen.add(index);
          if (ringsMeet(quad, this.#rings[index] as Ring)) return true;
        }
      }
    }
    return false;
  }
}

/** A ring's bounding box: `minX, maxX, minZ, maxZ`. */
function boundsOf(ring: Ring): readonly [number, number, number, number] {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (let i = 0; i + 1 < ring.length; i += 2) {
    minX = Math.min(minX, ring[i] as number);
    maxX = Math.max(maxX, ring[i] as number);
    minZ = Math.min(minZ, ring[i + 1] as number);
    maxZ = Math.max(maxZ, ring[i + 1] as number);
  }
  return [minX, maxX, minZ, maxZ];
}

/** Whether two rings overlap: an edge of one crosses the other's, or one stands inside the other. */
function ringsMeet(a: Ring, b: Ring): boolean {
  if (b.length < 6 || a.length < 6) return false;
  if (insideRing(b, a[0] as number, a[1] as number)) return true;
  if (insideRing(a, b[0] as number, b[1] as number)) return true;
  const n = a.length / 2;
  const m = b.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    for (let k = 0, l = m - 1; k < m; l = k, k += 1) {
      if (
        segmentsMeet(
          a[j * 2] as number,
          a[j * 2 + 1] as number,
          a[i * 2] as number,
          a[i * 2 + 1] as number,
          b[l * 2] as number,
          b[l * 2 + 1] as number,
          b[k * 2] as number,
          b[k * 2 + 1] as number,
        )
      ) {
        return true;
      }
    }
  }
  return false;
}

/** How far along the ridge from its middle a chimney stands, as a share of its half: **0.7**. */
const CHIMNEY_ALONG_RIDGE = 0.7;

/** A chimney astride the ridge, toward its `end` — #1581, {@link CHIMNEY}'s size, wearing the walls. */
function chimney(
  into: TriangleFloats,
  rectangle: Rectangle,
  ridge: Ridge,
  heights: readonly [eaves: number, floor: number],
  end: number,
): void {
  const along = end * CHIMNEY_ALONG_RIDGE * Math.min(ridge.half, rectangle.halfLong);
  // #1785: astride a saltbox's ridge, which stands off the axis.
  const across = ridge.offset ?? 0;
  box(
    into,
    across === 0
      ? [rectangle.cx + rectangle.ux * along, rectangle.cz + rectangle.uz * along]
      : [
          rectangle.cx + rectangle.ux * along - rectangle.uz * across,
          rectangle.cz + rectangle.uz * along + rectangle.ux * across,
        ],
    [rectangle.ux, rectangle.uz],
    [CHIMNEY.along / 2, CHIMNEY.across / 2],
    [heights[0], ridge.top + CHIMNEY.above, heights[1]],
    PLAIN,
    { top: true, bottom: false },
  );
}

/** Where a steeple stands — #2021: its tower's centre, its axis and half its side. */
interface SteepleSite {
  readonly cx: number;
  readonly cz: number;
  readonly ux: number;
  readonly uz: number;
  readonly half: number;
}

/**
 * A place of worship's steeple site — #2021: at the `end` (±1) of `rectangle`'s
 * long axis, {@link STEEPLE}'s size, stepped inward until its tower stands on
 * `ring`; `undefined` where it never does, or the footprint is too narrow or
 * too short for a tower beside a nave.
 */
function steepleSiteOf(ring: Ring, rectangle: Rectangle, end: number): SteepleSite | undefined {
  const { cx, cz, ux, uz, halfLong, halfShort } = rectangle;
  const half = Math.min(STEEPLE.most, Math.max(STEEPLE.least, STEEPLE.share * 2 * halfShort)) / 2;
  // Narrower than the tower and a metre, or too short for a nave behind it: no room.
  if (2 * halfShort < 2 * half + 1 || 2 * halfLong < (1 + STEEPLE.nave) * 2 * half) {
    return undefined;
  }
  // The part of the tower that must stand on the footprint: all but its proud face.
  const inner = half - STEEPLE.proud - STEEPLE.seat;
  for (let back = 0; back <= halfLong - half; back += STEEPLE.step) {
    const along = end * (halfLong - half + STEEPLE.proud - back);
    const x = cx + ux * along;
    const z = cz + uz * along;
    const on = [
      [inner, inner],
      [inner, -inner],
      [-inner, inner],
      [-inner, -inner],
    ].every(([e, n]) =>
      insideRing(
        ring,
        x + ux * (e as number) + uz * (n as number),
        z + uz * (e as number) - ux * (n as number),
      ),
    );
    if (on) return { cx: x, cz: z, ux, uz, half };
  }
  return undefined;
}

/**
 * A steeple — #2021: a square tower from `bottom` to `top`, plain and in the
 * walls' cladding, into `wall`, and its pyramidal spire, in the roof's, into
 * `roof`: 12 triangles, and none past the roles a plan already has. Since
 * #2100 a belfry's band round the tower's top, its four sides, its underside
 * and its top painted in `trim` (12 more, 24 in all near; the far level keeps
 * the tower and spire's 12); the spire shaded as a slope at {@link STEEPLE}'s
 * `lit` pitch, and the tower and spire carrying a facade that says how high
 * they stand, as a wall's and a roof's do.
 */
function steeple(
  writing: Pick<Writing, 'wall' | 'trim'>,
  /** Where the spire's faces go: `roof`, or {@link Writing}'s `spire` where a tagged roof is the nave's only — #2206. */
  spire: TriangleFloats,
  site: SteepleSite,
  heights: readonly [bottom: number, top: number, floor: number],
  styles: { readonly wall: Style; readonly roof: Style },
  // #1794: how far the spire rises over the tower, metres; #2021's `spire` sides by default.
  spireRise?: number,
): void {
  const { cx, cz, ux, uz, half } = site;
  const [, top, floor] = heights;
  box(
    writing.wall,
    [cx, cz],
    [ux, uz],
    [half, half],
    heights,
    plainIn(styles.wall),
    { top: false, bottom: false },
    true,
  );
  // #2100: the belfry's band round the tower's top, closed underneath and on top (the spire
  // stands inside it), so no slit shows between the spire's foot and the band's face; painted
  // in the trim's paint (the owner's ruling on #2115), so it reads as a band, not as its shadow.
  const band = half + STEEPLE.band.proud;
  box(
    writing.trim,
    [cx, cz],
    [ux, uz],
    [band, band],
    [top - STEEPLE.band.height, top, floor],
    PAINTED,
    { top: true, bottom: true },
  );
  const rise = spireRise ?? 2 * half * STEEPLE.spire;
  const apex: Vec = [cx, top + rise, cz];
  const slant = Math.hypot(rise, half);
  // #2100: shaded as a slope at `lit`, a touch steeper than the town's roofs.
  const lit = (STEEPLE.lit * Math.PI) / 180;
  const across = Math.sin(lit);
  const up = Math.cos(lit);
  /** The spire's foot above the floor, metres: where its facade's `v` starts. */
  const foot = top - floor;
  // Each face's outward axis `(dx, dz)`; its base runs along `(dz, −dx)`.
  for (const [dx, dz] of [
    [ux, uz],
    [-ux, -uz],
    [uz, -ux],
    [-uz, ux],
  ] as const) {
    const corner = (side: number): Vec => [
      cx + dx * half + dz * side * half,
      top,
      cz + dz * half - dx * side * half,
    ];
    triangle(
      spire,
      [corner(-1), corner(1), apex],
      [dx * across, up, dz * across],
      [
        [-half / STOREY_METRES, 0],
        [half / STOREY_METRES, 0],
        [0, slant / STOREY_METRES],
      ],
      plainIn(styles.roof),
      // A roof slope's facade, metres along its foot and up it (`pitchedRoof`'s), counted
      // from the foot's height above the floor, so no weathering of a wall's foot reaches it.
      [
        [-half, foot],
        [half, foot],
        [0, foot + slant],
      ],
    );
  }
}

/** Scratch for {@link groundBesideRoad}. */
const groundBeside: BesideTheRoad = { along: 0, lateral: 0, distance: 0 };

/**
 * The drawn ground at `(x, z)` beside `profile`'s road, as rule 4 reads it
 * under a footprint's middle, or `undefined` where no road is near enough —
 * #4829: what a building planned against one view of a free ride's road is
 * raised or lowered by when the view is another.
 */
export function groundBesideRoad(
  profile: RouteProfile,
  origin: CorridorOrigin,
  x: number,
  z: number,
  land: LandClassMask,
): number | undefined {
  for (const reach of GROUND_REACHES) {
    const square = roadSquareNear(profile, origin, x, z, reach);
    if (!nearestInRoadSquare(square, x, z, groundBeside)) continue;
    if (groundBeside.distance > reach) continue;
    const { along, lateral } = groundBeside;
    return terrainHeightAt(profile, origin, scatterSeed(profile), along, lateral, land);
  }
  return undefined;
}

/** How many triangles a role's floats are. */
function trianglesOf(floats: TriangleFloats): number {
  return floats.length / (3 * FOOTPRINT_VERTEX_FLOATS);
}

/**
 * The reaches the nearest stretch of road is looked for within, doubling from
 * a cell of `road-grid.ts`' grid to past a tile's far corner: a search costs
 * its reach squared, and most footprints are near the road.
 */
const GROUND_REACHES = [32, 64, 128, 256, 512, 1_024, 2_560] as const;

/** Scratch: the road segments near the footprint being planned. */
const nearSegments: number[] = [];

/** Scratch: where {@link groundOfAnotherPass} found one. */
const otherPass: BesideTheRoad = { along: 0, lateral: 0, distance: 0 };
const otherFound: BesideTheRoad = { along: 0, lateral: 0, distance: 0 };

/**
 * Where `(x, z)` is beside another pass of the road than `own`'s, into
 * `into` — #3140: the nearest point of `road` more than
 * `terrain.ts` §`RETRACE_RATIO` times its reach along the route from `own`,
 * and no more than `terrain.ts` §`RETRACE_OVERLAP_METRES` further off than
 * `own`. `false`, and `into` untouched, where there is none.
 *
 * ⚠️ **Why a footprint reads it.** A recorded way out and way back along one
 * road carry their own elevations, and each frame draws the ground beside the
 * road at the height of the pass the rider is on. Planned on its nearest pass
 * alone, a house beside the way back on `turnaround-coast.test.ts`' coast
 * turnaround (+2.7 % out, −0.5 % back) stood 5.3 m over the ground drawn
 * under it on the way out — the owner's floating house of 2026-11-24.
 * Planned on both — its foot under the lower, its floor over the higher — it
 * stands on either; and where the two differ by more than
 * {@link FOOTPRINT_MAX_GROUND_RANGE_METRES} it is `too-steep`, as on any
 * ground that varies that much under it, rather than drawn on a plinth.
 *
 * ⚠️ **Not by drawing the later pass at the earlier's heights.** #3140's
 * first commit did, and #3127's review found the rider then saw a road
 * drawn level, or falling, where they climbed (12 m off the recorded heights
 * on an out-and-back 6 m over, 48 m on a stacked switchback). Held to within
 * 1 % of the felt grade, the two passes were still metres apart, and the
 * coast fixture's sea, levelled from the drawn way back, lay 7 m under the
 * road at the turn, a bank steeper than 2 in 1 (#3103's step test, 0.21 to
 * 0.29 m over). So each pass keeps its own heights.
 */
function groundOfAnotherPass(
  road: RoadSquare,
  x: number,
  z: number,
  own: BesideTheRoad,
  into: BesideTheRoad,
): boolean {
  const reach = own.distance + RETRACE_OVERLAP_METRES;
  const nearby = { along: own.along, by: RETRACE_RATIO * reach + road.road.step };
  if (!nearestInRoadSquare(road, x, z, otherFound, nearby)) return false;
  if (otherFound.distance > reach) return false;
  into.along = otherFound.along;
  into.lateral = otherFound.lateral;
  into.distance = otherFound.distance;
  return true;
}

/** Scratch: the road segments near a front porch being placed — #1589. */
const porchSegments: number[] = [];

/**
 * Whether a footprint's roof is pitched — #1540's P-11: small, rectangular,
 * low, and residential or farmland — since #1660 rectangular or 1 to 3
 * rectangles; and since #1635 not terraced, since a
 * terraced roof is flat behind its parapet and cornice. One named rule, so a
 * later one extends it rather than copying it.
 */
function pitchedFootprint(footprint: {
  readonly area: number;
  readonly rectangularity: number;
  readonly wallHeight: number;
  readonly use: FootprintUse;
  readonly terraced: boolean;
  /** #1660: whether it is 1 to 3 rectangles ({@link rectanglesOf}), which replaces the rectangularity gate. */
  readonly rectilinear: boolean;
}): boolean {
  const { area, rectangularity, wallHeight, use, terraced, rectilinear } = footprint;
  return (
    !terraced &&
    area <= FOOTPRINT_GABLE_MAX_AREA &&
    (rectilinear || rectangularity >= FOOTPRINT_GABLE_MIN_RECTANGULARITY) &&
    wallHeight <= FOOTPRINT_GABLE_MAX_EAVES_METRES &&
    // #1791: and a mapped civic block's low hip.
    (use === 'residential' || use === 'farmland' || use === 'civic')
  );
}

/**
 * A stretch of a footprint's outer edge that it shares with a neighbour —
 * #1635: from `from` to `to` metres along edge `edge` (from its first
 * vertex), and the neighbour's eaves.
 */
interface PartyWall {
  readonly edge: number;
  readonly from: number;
  readonly to: number;
  readonly neighbourEaves: number;
  /**
   * #3132: whether the two are a terrace (#1635: both in {@link TERRACE_CLASSES},
   * or mapped as a `terrace`), whose roofs are flat behind a parapet. A flush
   * wall shared outside a terrace ({@link PARTY_WALL_FLUSH_METRES}) is drawn
   * once as a party wall is, and changes nothing else about either building.
   */
  readonly terrace: boolean;
}

const NO_PARTY_WALLS: readonly PartyWall[] = [];

/** Where a neighbour stands against each edge, metres along it, by the edge's index — #3334, #4824. */
function sharedStretches(party: readonly PartyWall[]): ReadonlyMap<number, readonly KitStretch[]> {
  const shared = new Map<number, KitStretch[]>();
  for (const { edge, from, to } of party) {
    const stretches = shared.get(edge) ?? [];
    stretches.push([from, to]);
    shared.set(edge, stretches);
  }
  return shared;
}

/**
 * Two edges of buildings that are not a terrace are one wall within this
 * perpendicular offset: **1 cm** — #3132. Such a wall was drawn by both: their
 * parapets on one plane, one of them facing the way the other's wall does,
 * flickered (z-fighting) on the owner's tablet ride of 2026-11-24. Flush, so a
 * gap between two detached buildings, however narrow, keeps both its walls.
 */
export const PARTY_WALL_FLUSH_METRES = 0.01;

/** The side of a cell of {@link partyWallsOf}' edge grid: **16 m**. */
const PARTY_CELL_METRES = 16;

/**
 * The most edges a cell of that grid holds: **1,024** — #4871. The fullest of
 * a dense city's holds 76. A tile is untrusted input, and every edge of one
 * that stacks its buildings on one place was tested against every other, in
 * one step of the plan and with a wall kept for each pair. An edge past this
 * finds no party wall there, and is drawn whole.
 */
const PARTY_CELL_EDGES = 1_024;

/**
 * Every kept footprint's party walls, by its corridor index — #1635: an edge
 * of one and an edge of another within {@link PARTY_WALL_OFFSET_METRES} and
 * {@link PARTY_WALL_ANGLE_DEGREES} of one line, overlapping by at least
 * {@link PARTY_WALL_MIN_OVERLAP_METRES}, both footprints `building`s in one
 * of {@link TERRACE_CLASSES}. The overlap is the party wall, on each.
 *
 * The edges are put in a grid of {@link PARTY_CELL_METRES} cells and each is
 * tested against those in its own cells only, never every pair.
 */
function* partyWallsOf(
  measured: readonly (Measured | undefined)[],
): Steps<Map<number, PartyWall[]>> {
  const walls = new Map<number, PartyWall[]>();
  // #1791: a footprint mapped as a terrace is a candidate whatever its class.
  const terraced = (each: Measured): boolean =>
    TERRACE_CLASSES.has(each.urbanClass) || each.family === 'terrace';
  // Every edge of every building, as `owner, edge` pairs, in the cells its box reaches.
  // #3132: in any class: outside a terrace a wall is shared only where it is flush.
  const owners: number[] = [];
  const edges: number[] = [];
  const cells = new Map<number, number[]>();
  const key = (ix: number, iz: number): number => (ix + 0x8000) * 0x1_0000 + (iz + 0x8000);
  const reach = PARTY_WALL_OFFSET_METRES;
  const cellsOf = (ring: Ring, edge: number, visit: (cell: number) => void): void => {
    const n = ring.length / 2;
    const j = (edge + 1) % n;
    const ax = ring[edge * 2] as number;
    const az = ring[edge * 2 + 1] as number;
    const bx = ring[j * 2] as number;
    const bz = ring[j * 2 + 1] as number;
    const x1 = Math.floor((Math.max(ax, bx) + reach) / PARTY_CELL_METRES);
    const z0 = Math.floor((Math.min(az, bz) - reach) / PARTY_CELL_METRES);
    const z1 = Math.floor((Math.max(az, bz) + reach) / PARTY_CELL_METRES);
    for (let ix = Math.floor((Math.min(ax, bx) - reach) / PARTY_CELL_METRES); ix <= x1; ix += 1) {
      for (let iz = z0; iz <= z1; iz += 1) visit(key(ix, iz));
    }
  };
  for (const [owner, each] of measured.entries()) {
    // #4870: a tower on a slope shares none. The skyline may draw a tower and not the lower
    // one beside it, and a wall left to that one was a hole in the tower.
    if (each === undefined || each.part || each.steep) continue;
    yield undefined;
    const n = each.drawn.length / 2;
    for (let edge = 0; edge < n; edge += 1) {
      const index = owners.length;
      owners.push(owner);
      edges.push(edge);
      cellsOf(each.drawn, edge, (cell) => {
        const list = cells.get(cell);
        if (list === undefined) cells.set(cell, [index]);
        else if (list.length < PARTY_CELL_EDGES) list.push(index);
      });
    }
  }
  const sinLimit = Math.sin((PARTY_WALL_ANGLE_DEGREES * Math.PI) / 180);
  const add = (owner: number, wall: PartyWall): void => {
    const list = walls.get(owner);
    if (list === undefined) walls.set(owner, [wall]);
    else list.push(wall);
  };
  const seen = new Set<number>();
  for (let index = 0; index < owners.length; index += 1) {
    const owner = owners[index] as number;
    const a = measured[owner] as Measured;
    const edge = edges[index] as number;
    if (edge === 0) yield undefined;
    const ring = a.drawn;
    const n = ring.length / 2;
    const j = (edge + 1) % n;
    const px = ring[edge * 2] as number;
    const pz = ring[edge * 2 + 1] as number;
    const length = Math.hypot((ring[j * 2] as number) - px, (ring[j * 2 + 1] as number) - pz);
    if (!(length >= PARTY_WALL_MIN_OVERLAP_METRES)) continue;
    const dx = ((ring[j * 2] as number) - px) / length;
    const dz = ((ring[j * 2 + 1] as number) - pz) / length;
    seen.clear();
    cellsOf(ring, edge, (cell) => {
      for (const other of cells.get(cell) ?? []) {
        // Each pair once: the later edge is tested from the earlier owner.
        const otherOwner = owners[other] as number;
        if (otherOwner <= owner || seen.has(other)) continue;
        seen.add(other);
        const b = measured[otherOwner] as Measured;
        const otherEdge = edges[other] as number;
        const terrace = terraced(a) && terraced(b);
        const shared = sharedStretch(
          px,
          pz,
          dx,
          dz,
          length,
          b.drawn,
          otherEdge,
          sinLimit,
          terrace ? PARTY_WALL_OFFSET_METRES : PARTY_WALL_FLUSH_METRES,
        );
        if (shared === undefined) continue;
        add(owner, { edge, from: shared[0], to: shared[1], neighbourEaves: b.eaves, terrace });
        add(otherOwner, {
          edge: otherEdge,
          from: shared[2],
          to: shared[3],
          neighbourEaves: a.eaves,
          terrace,
        });
      }
    });
  }
  for (const list of walls.values()) {
    yield undefined;
    list.sort((p, q) => p.edge - q.edge || p.from - q.from);
  }
  return walls;
}

/**
 * Where edge `edge` of `ring` and the edge from `(px, pz)` along `(dx, dz)`
 * for `length` are one wall — #1635: the overlap, as metres along the first
 * edge and then along `ring`'s, or `undefined` where they are not.
 */
function sharedStretch(
  px: number,
  pz: number,
  dx: number,
  dz: number,
  length: number,
  ring: Ring,
  edge: number,
  sinLimit: number,
  /** #3132: how far off this edge's line the other may stand. */
  offset: number = PARTY_WALL_OFFSET_METRES,
): readonly [number, number, number, number] | undefined {
  const n = ring.length / 2;
  const j = (edge + 1) % n;
  const qx = ring[edge * 2] as number;
  const qz = ring[edge * 2 + 1] as number;
  const rx = ring[j * 2] as number;
  const rz = ring[j * 2 + 1] as number;
  const otherLength = Math.hypot(rx - qx, rz - qz);
  if (!(otherLength >= PARTY_WALL_MIN_OVERLAP_METRES)) return undefined;
  const gx = (rx - qx) / otherLength;
  const gz = (rz - qz) / otherLength;
  if (Math.abs(dx * gz - dz * gx) > sinLimit) return undefined;
  const s0 = (qx - px) * dx + (qz - pz) * dz;
  const s1 = (rx - px) * dx + (rz - pz) * dz;
  const from = Math.max(0, Math.min(s0, s1));
  const to = Math.min(length, Math.max(s0, s1));
  if (!(to - from >= PARTY_WALL_MIN_OVERLAP_METRES)) return undefined;
  // The other edge's offset from this one's line where the overlap starts and ends.
  const offsetAt = (s: number): number => {
    const t = (s - s0) / (s1 - s0);
    const x = qx + (rx - qx) * t - px;
    const z = qz + (rz - qz) * t - pz;
    return Math.abs(x * dz - z * dx);
  };
  if (offsetAt(from) > offset || offsetAt(to) > offset) {
    return undefined;
  }
  // The same stretch along the other edge.
  const along = (s: number): number =>
    Math.min(otherLength, Math.max(0, (px + dx * s - qx) * gx + (pz + dz * s - qz) * gz));
  const u0 = along(from);
  const u1 = along(to);
  return [from, to, Math.min(u0, u1), Math.max(u0, u1)];
}

/**
 * The pieces of an edge `length` long that `party` (its party walls, sorted)
 * cut it into, in order: each `[from, to, wall]`, `wall` undefined off them.
 */
function edgePieces(
  length: number,
  party: readonly PartyWall[],
): readonly (readonly [number, number, PartyWall | undefined])[] {
  const pieces: [number, number, PartyWall | undefined][] = [];
  let at = 0;
  for (const wall of party) {
    const from = Math.max(at, wall.from);
    const to = Math.min(length, wall.to);
    if (!(to > from)) continue;
    if (from > at) pieces.push([at, from, undefined]);
    pieces.push([from, to, wall]);
    at = to;
  }
  if (length > at) pieces.push([at, length, undefined]);
  return pieces;
}

/**
 * Where a party wall's face shows from, between `bottom` and `top`, on a
 * building whose eaves are `eaves` — #1635: above the neighbour's roof, and
 * only where the neighbour is lower by more than
 * {@link PARTY_WALL_SAME_HEIGHT_METRES}; `undefined` where none of it shows.
 */
function partyFaceFrom(
  wall: PartyWall,
  eaves: number,
  bottom: number,
  top: number,
): number | undefined {
  if (!(eaves - wall.neighbourEaves > PARTY_WALL_SAME_HEIGHT_METRES)) return undefined;
  const from = Math.max(bottom, wall.neighbourEaves);
  return from < top ? from : undefined;
}

/**
 * Every mapped footprint in the corridor, planned or dropped — #1540.
 *
 * `land` is the ride's land-class mask (#1546), built from the same corridor;
 * `NO_LAND_CLASS` reads every footprint as on unmapped land, which is rule 2
 * switched off. `urban` is the ride's urban class (#1633), built at the press
 * beside the mask; with none every plan's {@link FootprintPlan.urban} is
 * `unknown`. `maxVertices` is rule 6's cap, a parameter so the triangle
 * budget's control can lift it.
 */
export function footprintPlans(
  ...asked: Parameters<typeof footprintPlansSteps>
): PlannedFootprints {
  return finished(footprintPlansSteps(...asked));
}

/** Every plan, and how many footprints came to each verdict. @see footprintPlans */
export interface PlannedFootprints {
  readonly plans: readonly FootprintPlan[];
  readonly verdicts: FootprintVerdicts;
}

/** Which of `buildings`, none of `only` and no part, come near enough one of `only` to share a wall. */
function touching(
  buildings: readonly BuildingFeature[],
  only: ReadonlySet<number>,
): ReadonlySet<number> {
  const boxes = buildings.map(({ rings }) => boundsOf(rings[0] ?? new Float32Array(0)));
  const chosen = [...only].map((at) => boxes[at] as (typeof boxes)[number]);
  const reach = PARTY_WALL_OFFSET_METRES;
  const found = new Set<number>();
  boxes.forEach(([minX, maxX, minZ, maxZ], at) => {
    if (only.has(at) || buildings[at]?.kind === 'building_part') return;
    const meets = chosen.some(
      ([x0, x1, z0, z1]) =>
        minX <= x1 + reach && maxX >= x0 - reach && minZ <= z1 + reach && maxZ >= z0 - reach,
    );
    if (meets) found.add(at);
  });
  return found;
}

/** {@link footprintPlans}, put down between footprints — #4408. */
export function* footprintPlansSteps(
  corridor: WorldCorridor,
  land: LandClassMask,
  profile: RouteProfile,
  origin: CorridorOrigin,
  maxVertices: number = FOOTPRINT_MAX_VERTICES,
  urban?: UrbanClassMap,
  options: FootprintPlanOptions = {},
): Steps<PlannedFootprints> {
  // The ground's seed: the route's, as the scene draws the ground with (`scene.ts`).
  const seed = scatterSeed(profile);
  // #2902: and the seed each plan's own choices are drawn from, the ground's unless given.
  const draws = options.seed ?? seed;
  // #2973: the streets drawn beside the route, unless `-nearby-streets` is off.
  const streets =
    options.nearbyStreets === false
      ? NO_NEARBY_STREETS
      : yield* nearbyStreetsSteps(corridor, profile, origin);
  // #1790: each footprint's mapped roof and storeys, unless `-mapped-roof-shape` is off.
  const mapped = options.mappedRoofShape ?? true;
  // #1792: and its mapped colours and materials, unless `-mapped-paint` is off.
  const mappedPaint = options.mappedPaint ?? true;
  const counts: Record<FootprintVerdict, number> = {
    kept: 0,
    'on-excluded-land': 0,
    'on-road': 0,
    'on-street': 0,
    'too-steep': 0,
    'too-small': 0,
    'too-large': 0,
    'in-the-air': 0,
  };
  const plans: FootprintPlan[] = [];
  // #1792: which of each plan's wall and roof paints is its mapped colour, by its place in `plans`.
  const pinned: PinnedPaint[] = [];
  // #1588: every footprint, planned or not, so a driveway keeps off each.
  const others = new RingGrid(
    corridor.buildings.map((building) => building.rings[0] ?? new Float32Array(0)),
  );
  // #1601: every porch and driveway placed so far, so a porch keeps off a
  // neighbour's porch and drive, and a driveway off a neighbour's porch.
  const porches = new RingGrid([]);
  const driveways = new RingGrid([]);
  // #1634: the tagged footprints an untagged one is chosen beside — only with a class.
  const tagged = urban === undefined ? undefined : new TaggedNeighbours(corridor.buildings);
  // #1635: every footprint measured before any is built, so a party wall is found between two.
  const measured: (Measured | undefined)[] = [];
  // #1791: each footprint's mapped building type, unless the lever is off.
  const typed = options.buildingTypes ?? true;
  // #2023: and what an untagged one is inferred to be, while the type is read. Only a house
  // the planner keeps is a garage's neighbour (owner, 2026-11-03), so whether a footprint is
  // kept is measured the first time a garage asks — a verdict never depends on the type.
  const keeps = new Map<number, boolean>();
  const kept = (index: number): boolean => {
    let keep = keeps.get(index);
    if (keep === undefined) {
      const building = corridor.buildings[index] as BuildingFeature;
      keep =
        typeof measureFootprint(
          building,
          corridor,
          land,
          urban,
          profile,
          origin,
          seed,
          maxVertices,
          streets,
          tagged,
          mapped,
          false,
          typed,
        ) !== 'string';
      keeps.set(index, keep);
    }
    return keep;
  };
  const untagged = typed
    ? new Untagged(
        corridor,
        {
          outbuildings: options.inferredOutbuildings ?? true,
          barns: options.inferredBarns ?? true,
          commercial: options.inferredCommercial ?? true,
        },
        kept,
      )
    : undefined;
  const measure = (building: BuildingFeature, own: number): ReturnType<typeof measureFootprint> =>
    measureFootprint(
      building,
      corridor,
      land,
      urban,
      profile,
      origin,
      seed,
      maxVertices,
      streets,
      tagged,
      mapped,
      false,
      typed,
      untagged === undefined ? undefined : { untagged, own },
      options.mappedPois ?? true,
      draws,
    );
  // #4829: and those that may share a wall with one of the few asked for, which are not planned.
  const beside =
    options.only === undefined ? undefined : touching(corridor.buildings, options.only);
  for (const [own, building] of corridor.buildings.entries()) {
    if (options.only?.has(own) === false && beside?.has(own) !== true) {
      measured.push(undefined);
      continue;
    }
    yield undefined;
    const each = measure(building, own);
    keeps.set(own, typeof each !== 'string');
    if (typeof each === 'string') {
      counts[each] += 1;
      measured.push(undefined);
    } else {
      measured.push(each);
    }
  }
  // 7. #4861: no part left in the air by what the rules above dropped from under it.
  const held = yield* heldParts(
    measured.map((each, own) => pieceOf(corridor.buildings[own] as BuildingFeature, each)),
  );
  for (const [own, how] of held) {
    // #4871: one that is brought down is measured again.
    yield undefined;
    const each = how && asHeld(measured[own] as Measured, how, (as) => measure(as, own));
    if (each === undefined) counts['in-the-air'] += 1;
    measured[own] = each;
  }
  const holders = new Set([...held.values()].map((how) => how?.on));
  const party = yield* partyWallsOf(measured);
  const fronts: ShopFront[] = [];
  for (const [index, each] of measured.entries()) {
    if (each === undefined || options.only?.has(index) === false) continue;
    yield undefined;
    counts.kept += 1;
    const plan = planFootprint(
      each,
      land,
      profile,
      origin,
      seed,
      maxVertices,
      { grid: others, own: index, porches, driveways },
      party.get(index) ?? NO_PARTY_WALLS,
      {
        split: options.splitRoofs ?? true,
        flat: false,
        variants: options.roofVariants === false ? 'off' : (options.roofVariant ?? 'archetype'),
        mapped,
      },
      {
        on: options.houseArchetypes ?? true,
        dropped: 0,
        dormers: options.dormerVariants ?? true,
        porches: options.archetypePorches ?? true,
        buildings: options.commercialArchetypes ?? true,
        steeples: options.steeples ?? true,
        mappedPaint,
        startYear: options.mappedStartYear ?? true,
        churches: options.landmarkChurches ?? true,
        civicLandmarks: options.landmarkCivic ?? true,
        houseStyles: options.houseStyles ?? true,
        houseModels: options.houseModels,
        facadeKit: options.facadeKit ?? true,
      },
    );
    const on = held.get(index)?.on;
    plans.push({
      ...plan,
      ...(holders.has(index) ? { own: index } : {}),
      ...(on === undefined ? {} : { on }),
      ...(options.placed === true ? { place: index } : {}),
    });
    // #1792: a mapped colour is the building's own, which no neighbour moves it off.
    // #2975: and a canopy's white, its band and its pumps are a canopy's own.
    pinned.push(
      each.canopy ? CANOPY_PINNED : mappedPaint ? pinnedPaintOf(plan, each.building) : NOT_PINNED,
    );
    // #2848: a shop's front, for its apron once every porch and driveway is placed.
    if (takesApron(each)) {
      fronts.push({
        at: plans.length - 1,
        each,
        own: index,
        party: party.get(index) ?? NO_PARTY_WALLS,
      });
    }
  }
  // #2848: an apron before each shop's front, off everything the loop above placed; before
  // the terraced blocks, which keep off them.
  if (options.shopAprons ?? true) {
    yield* layAprons(plans, fronts, corridor, land, urban, profile, origin, seed, {
      grid: others,
      porches,
      driveways,
    });
  }
  // #1637: and a city centre's lots, as terraced blocks, off every one kept.
  // Not footprints of the corridor's, so no verdict counts them.
  if (urban !== undefined) {
    plans.push(
      ...(yield* terracePlans(
        corridor,
        land,
        urban,
        profile,
        origin,
        seed,
        draws,
        maxVertices,
        streets,
        plans,
        {
          grid: others,
          own: -1,
          porches,
          driveways,
          tagged,
          terrace: true,
        },
        { split: options.splitRoofs ?? true, flat: false },
        // #3334: wrapped in the downtown kit's pieces as a mapped shop is, unless the lever is off.
        options.facadeKit ?? true,
      )),
    );
  }
  return { plans: yield* paintTown(plans, pinned, options.painted), verdicts: counts };
}

/**
 * A plan's ground as #1550's lots and #1637's terraced blocks keep off it: its
 * footprint, its driveway (#1588) and its apron (#2848).
 */
function groundRingsOf(plan: FootprintPlan): Ring[] {
  const rings = [plan.footprint];
  if (plan.driveway.length > 0) rings.push(plan.driveway);
  if (plan.apron.length > 0) rings.push(plan.apron);
  return rings;
}

/** A kept footprint #2848 may lay an apron before: its place in the plans, and what it was measured as. */
interface ShopFront {
  /** Its plan's place in the plans. */
  readonly at: number;
  readonly each: Measured;
  /** Its footprint's place in the corridor's buildings, which the footprints' grid knows it by. */
  readonly own: number;
  readonly party: readonly PartyWall[];
}

/**
 * Whether a measured footprint is one #2848 lays an apron before: what
 * `building-archetypes.ts` reads as commercial — its use commercial — and no
 * `building_part`. Every main-street block and strip front is one, and so is
 * a commercial footprint no cue takes. A mapped type sets the use over the
 * land's guess ({@link FAMILY_USE}), so a shop mapped (or inferred, #2026) on
 * any land is one, and a mapped house, garage or shed on commercial land is
 * not. #2975: a shop or café the map's POIs make one is commercial, so takes
 * one as any other shop does; a fuel station's canopy is no shop front and
 * takes none, and no apron is laid on its forecourt, which is a driveway.
 */
function takesApron(each: Measured): boolean {
  return each.use === 'commercial' && !each.part && !each.canopy;
}

/**
 * An apron's paving — #2848: each piece's corners {@link APRON}'s `lift`
 * above the drawn ground beneath them, as a driveway's are
 * ({@link drivewayPaving}), the pieces ending on the lines the ground bends
 * on (`shop-aprons.ts` §`ShopApron.levels`), painted by the shader
 * ({@link CLAD_PAVING}). Its `u, v` are metres out from the wall and along
 * it, so the slabs' joints run from the wall to the kerb.
 */
function apronPaving(
  into: TriangleFloats,
  apron: ShopApron,
  width: number,
  groundAt: (x: number, z: number) => number,
): void {
  const corners = apronTriangles(apron);
  const face = plainIn([CLAD_PAVING, 0, width, -1]);
  for (let at = 0; at + 12 <= corners.length; at += 12) {
    const corner = (which: number): Vec => {
      const x = corners[at + which * 4] as number;
      const z = corners[at + which * 4 + 1] as number;
      return [x, groundAt(x, z) + APRON.lift, z];
    };
    const metres = (which: number): Pair => [
      corners[at + which * 4 + 3] as number,
      corners[at + which * 4 + 2] as number,
    ];
    triangle(
      into,
      [corner(0), corner(1), corner(2)],
      [0, 1, 0],
      [AT_NOUGHT, AT_NOUGHT, AT_NOUGHT],
      face,
      [metres(0), metres(1), metres(2)],
    );
  }
}

/**
 * Lays #2848's aprons — `shop-aprons.ts` says which fronts get one and where
 * it lies — into `plans`, each plan that gets one replaced by itself with its
 * `apron` outline, its `apron` role's triangles and their count.
 *
 * ⚠️ **After every plan is made**, so an apron keeps off every porch and
 * driveway of the corridor, whichever footprint the map lists first. An apron
 * that would put its plan past {@link FOOTPRINT_MAX_TRIANGLES} is not laid.
 *
 * No apron is asked about another: each column runs from the wall straight
 * to the nearest point of the road, and two such lines never cross, so one
 * front's ground reaches another's only through that front's own building,
 * which stops it.
 */
function* layAprons(
  plans: FootprintPlan[],
  fronts: readonly ShopFront[],
  corridor: WorldCorridor,
  land: LandClassMask,
  urban: UrbanClassMap | undefined,
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  others: { readonly grid: RingGrid; readonly porches: RingGrid; readonly driveways: RingGrid },
): Steps<void> {
  if (fronts.length === 0) return;
  const sides = pavementSides(corridor, profile, origin);
  const ways = waterways(profile, seed, land);
  const leastCosine = Math.cos((JUNCTION_MIN_ANGLE_DEGREES * Math.PI) / 180);
  // The route's own street, mapped, as `cross-streets.ts` tells it from a side road: on the
  // drawn road, and along it.
  const whole = drawnRoadPoints(profile, origin);
  const alongRoute: AlongRoute = (x, z, dx, dz) => {
    const near = nearestOnDrawnRoad(profile, origin, x, z, JUNCTION_TOLERANCE_METRES);
    if (near === undefined) return false;
    const last = whole.points.length / 2 - 2;
    if (last < 0) return false;
    const segment = Math.max(0, Math.min(last, Math.floor(near.along / whole.step)));
    const headingX =
      (whole.points[segment * 2 + 2] as number) - (whole.points[segment * 2] as number);
    const headingZ =
      (whole.points[segment * 2 + 3] as number) - (whole.points[segment * 2 + 1] as number);
    const lengths = Math.hypot(dx, dz) * Math.hypot(headingX, headingZ);
    // A street of no length, or a road of none, has no heading to be across the other's.
    if (!(lengths > 0)) return true;
    return Math.abs(dx * headingX + dz * headingZ) / lengths >= leastCosine;
  };
  const obstacles = new ApronObstacles(corridor.paths, corridor.streets, alongRoute);
  // More footways and streets than the grids take: some went unread, so nothing is paved by them.
  if (obstacles.overflowed) return;
  const beside: BesideTheRoad = { along: 0, lateral: 0, distance: 0 };
  for (const { at, each, own, party } of fronts) {
    yield undefined;
    const { drawn, road } = each;
    const front = doorEdgeOf(drawn, road, party);
    if (front === undefined) continue;
    const { points, step } = road.road;
    const lastSegment = points.length / 2 - 2;
    const site: ApronSite = {
      beside(x, z) {
        if (lastSegment < 0 || !nearestInRoadSquare(road, x, z, beside)) {
          return undefined;
        }
        const { along, lateral, distance } = beside;
        if (!(distance > 0)) return undefined;
        // The nearest point of the centreline, from where along the road it is.
        const station = along / step;
        const segment = Math.max(0, Math.min(lastSegment, Math.floor(station)));
        const share = Math.max(0, Math.min(1, station - segment));
        const ax = points[segment * 2] as number;
        const az = points[segment * 2 + 1] as number;
        const nearX = ax + ((points[segment * 2 + 2] as number) - ax) * share;
        const nearZ = az + ((points[segment * 2 + 3] as number) - az) * share;
        const reach = Math.hypot(nearX - x, nearZ - z);
        if (!(reach > 0)) return undefined;
        // To the kerb's line, or to the back of a city centre's pavement where one is laid.
        const paved = cityPavementOn(profile, urban, sides, along, lateral >= 0 ? 1 : -1);
        return {
          towardX: (nearX - x) / reach,
          towardZ: (nearZ - z) / reach,
          distance,
          kerb: KERB_LATERAL_METRES + (paved ? CITY_PAVEMENT_WIDTH_METRES : APRON.short),
        };
      },
      clear(x, z) {
        // The classes the mask ranks above built-up land: an apron covers none of them.
        const here = land.classAt(x, z);
        if (here === 'bare') return false;
        if ((here === 'water' || here === 'wood' || here === 'park') && !land.protectedArea(x, z)) {
          return false;
        }
        if (!nearestInRoadSquare(road, x, z, beside)) return false;
        // The water the scene draws, and its banks, as a front path keeps off them.
        if (inWater(ways, profile, beside.along, beside.lateral)) return false;
        return !obstacles.onStreet(x, z);
      },
      free: (ring) =>
        !others.grid.meets(ring, own) &&
        !ringsMeet(ring, drawn) &&
        !others.porches.meets(ring, -1) &&
        !others.driveways.meets(ring, -1),
      footwayNear: (ring) => obstacles.footwayNear(ring),
      // The lines the drawn ground bends on: an apron's pieces end on them.
      bends: TERRAIN_COLUMN_OFFSETS,
    };
    const apron = shopApron({ ...edgeFrameOf(drawn, front.edge), length: front.length }, site);
    if (apron === undefined) continue;
    const plan = plans[at] as FootprintPlan;
    if (plan.triangleCount + apron.triangleCount > FOOTPRINT_MAX_TRIANGLES) continue;
    const groundAt = (x: number, z: number): number => {
      nearestInRoadSquare(road, x, z, beside);
      return terrainHeightAt(profile, origin, seed, beside.along, beside.lateral, land);
    };
    const paving = new TriangleFloats();
    apronPaving(paving, apron, front.length, groundAt);
    // The roles as they are: a porch's are written when first read (#1589), and stay so.
    const triangles = Object.defineProperties(
      {},
      Object.getOwnPropertyDescriptors(plan.triangles),
    ) as Record<FootprintRole, Float32Array>;
    triangles.apron = paving.taken();
    plans[at] = {
      ...plan,
      apron: apron.ring,
      triangles,
      triangleCount: plan.triangleCount + apron.triangleCount,
    };
  }
}

/**
 * How far a terraced block's front stands back from a city centre's
 * pavement, in metres: **0.5** — #1637, so its shop fronts and their doors
 * stand at the back of `streets.ts` §`CITY_PAVEMENT_WIDTH_METRES`, with no
 * front path.
 */
export const TERRACE_GAP_METRES = 0.5;

/** How deep a terraced block is, from its front back, in metres: **12** — #1637. */
export const TERRACE_DEPTH_METRES = 12;

/** How many storeys a terraced block has, seeded per plot and side: **3 or 4** — #1637. */
export const TERRACE_STOREYS: readonly number[] = [3, 4];

/** The key a terraced block's storeys are hashed under, apart from every other draw. */
const TERRACE_KEY = 0x16_37;

/**
 * How far toward its centroid a terraced block's ring is drawn in before it is
 * tested against the blocks already placed, as a share of the way: **0.05** —
 * #3416. Drawn in, a block meets a neighbour it only shares a side wall with
 * not at all (it stands at least 0.3 m off a plot's 12 m depth), and still
 * meets one planned on the same place, or across part of it.
 */
const TERRACE_TWIN_SHRINK = 0.05;

/** The ring drawn in by {@link TERRACE_TWIN_SHRINK} toward its own centroid. */
function drawnIn(ring: Ring): Float32Array {
  const { x, z } = centroidOf(ring);
  const into = new Float32Array(ring.length);
  for (let at = 0; at + 1 < ring.length; at += 2) {
    into[at] = (ring[at] as number) + (x - (ring[at] as number)) * TERRACE_TWIN_SHRINK;
    into[at + 1] = (ring[at + 1] as number) + (z - (ring[at + 1] as number)) * TERRACE_TWIN_SHRINK;
  }
  return into;
}

/** The road's stretches near the block `terracePlans` is deciding. */
const terraceSegments: number[] = [];

/** The terraced block `terracePlans` is deciding, as `settlements.ts` §`placeLot` writes one. */
const terraceScratch = new Float64Array(LOT_FLOATS);

/**
 * A city centre's lots — #1637. Where the ride's urban class is
 * `city-centre`, the lot plots `settlements.ts` §`lotsAt` divides the route
 * into ({@link lotSpacing}) are terraced blocks instead of its houses: on each
 * side of each plot, a block from the plot's start to its end — so blocks are
 * packed edge to edge with no side yard — from
 * {@link TERRACE_GAP_METRES} behind the city's pavement to
 * {@link TERRACE_DEPTH_METRES} behind that, {@link TERRACE_STOREYS} high,
 * planned as a commercial footprint is ({@link planFootprint}): a flat roof
 * behind its parapet under #1590's cornice, a shop front on the wall turned to
 * the road, and no porch, driveway or garage, all of which are a house's.
 *
 * A block stands only where a lot would: on built-up land at its middle and
 * corners and clear of every footprint kept, its driveway included
 * (`settlements.ts` §`lotStands`, #1550's rules 1 to 3), and then by every
 * rule a mapped footprint keeps — never on wood, water or park, and off every
 * stretch of the road by its clearance (ADR 0054 D-5.2, D-5.4), and with no
 * wall on the pavement even where a bend's chord sags toward it.
 *
 * ⚠️ **Planned with #1635's party walls — #1719.** Neighbouring blocks share a
 * side wall, so every block is measured first and the party walls found
 * between them ({@link partyWallsOf}) before any is planned: a shared face has
 * no window, and where a block is a storey taller than the next, only the
 * strip above the lower roof is drawn, plain. A block keeps clear of every
 * mapped footprint, so a party wall is only ever between two blocks. Until
 * #1719 each was planned with none, and a taller block's side kept its
 * windows down to the pavement against its neighbour.
 *
 * ⚠️ **One block a place — #3416.** A plan stands in the corridor's frame, so
 * a road ridden twice (an out-and-back, a lollipop's stem) would be planned
 * twice: the way back's plots lie on the way out's, and the two blocks of one
 * place would each take every edge for a party wall with the other, leaving a
 * roof floating over a strip of wall. So a block is dropped where it overlaps
 * one already placed ({@link TERRACE_TWIN_SHRINK}); a neighbour that only
 * shares a side wall with it is not an overlap. The way out's blocks come
 * first, so they are the ones that stand.
 */
function* terracePlans(
  corridor: WorldCorridor,
  land: LandClassMask,
  urban: UrbanClassMap,
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  // #2902: the seed its blocks' own choices are drawn from.
  draws: number,
  maxVertices: number,
  streets: NearbyStreets,
  kept: readonly FootprintPlan[],
  others: PlanNeighbours,
  roofing: RoofSplitting,
  facadeKit: boolean,
): Steps<FootprintPlan[]> {
  if (land.bytes === 0) return [];
  const index = footprintIndexOf(kept.flatMap(groundRingsOf));
  // #3055: `lotsAt`'s own grid, so on an open-world view a block is keyed on
  // the ride's plot, never the view's: plot `i` starts at `i·span − shift`.
  const grid = lotSpacing(profile);
  const { span, shift } = grid;
  const total: number = profile.totalDistance;
  const front = KERB_LATERAL_METRES + CITY_PAVEMENT_WIDTH_METRES + TERRACE_GAP_METRES;
  const back = front + TERRACE_DEPTH_METRES;
  const lot = { x: span / 2, back: -TERRACE_DEPTH_METRES / 2, front: TERRACE_DEPTH_METRES / 2 };
  const blocks: Measured[] = [];
  // #3416: every block placed so far, so a road ridden twice is planned once.
  const placed = new RingGrid([]);
  for (let plot = grid.first; plot <= grid.last; plot += 1) {
    const from = plot * span - shift;
    const to = (plot + 1) * span - shift;
    // A view's end cuts its first and last plots short: a block is a whole plot or none.
    if (grid.anchored && (from < 0 || to > total)) continue;
    const along = (plot + 0.5) * span - shift;
    if (urban.classAt(along) !== 'city-centre') continue;
    yield undefined;
    const middle = drawnRoadFrame(profile, origin, along);
    const start = drawnRoadFrame(profile, origin, from);
    const end = drawnRoadFrame(profile, origin, Math.min(total, to));
    if (middle === undefined || start === undefined || end === undefined) continue;
    for (const side of [1, -1] as const) {
      const out = (front + back) / 2;
      // Facing the road, as a lot does: back along the normal from its side.
      const rotation = Math.atan2(-middle.normalX * side, -middle.normalZ * side);
      placeLot(
        terraceScratch,
        middle.x + middle.normalX * out * side,
        middle.z + middle.normalZ * out * side,
        lot,
        rotation,
      );
      if (!lotStands(land, index, terraceScratch)) continue;
      const at = (frame: typeof start, lateral: number): [number, number] => [
        frame.x + frame.normalX * lateral * side,
        frame.z + frame.normalZ * lateral * side,
      ];
      const ring = Float32Array.from([
        ...at(start, front),
        ...at(end, front),
        ...at(end, back),
        ...at(start, back),
      ]);
      // The front is a chord between two frames: on a curve's outside it sags
      // toward the road, so measure the ring itself, not the frames it joins.
      const reach = span + back + KERB_LATERAL_METRES + CITY_PAVEMENT_WIDTH_METRES;
      const road = roadSegmentsNear(profile, origin, middle.x, middle.z, reach, terraceSegments);
      if (
        terraceSegments.length > 0 &&
        ringToRoad(ring, road, terraceSegments) < KERB_LATERAL_METRES + CITY_PAVEMENT_WIDTH_METRES
      ) {
        continue;
      }
      if (placed.meets(drawnIn(ring), -1)) continue;
      const draw = uniformFrom(
        slotHash(draws, wrappedCell(grid, plot), TERRACE_KEY + (side === 1 ? 1 : 2)),
        0,
      );
      const storeys = TERRACE_STOREYS[seededEntry(draw, TERRACE_STOREYS.length)] as number;
      // #1635: measured, then planned, as a mapped footprint is — every block
      // measured before any is planned, so the party walls between them are
      // found first (#1719).
      const measured = measureFootprint(
        {
          kind: 'building',
          heightMetres: storeys * STOREY_METRES,
          minHeightMetres: null,
          // A terrace block is the plan's own, and was never in a tile.
          ...NO_BUILDING_FIELDS,
          rings: [ring],
        },
        corridor,
        land,
        urban,
        profile,
        origin,
        seed,
        maxVertices,
        streets,
        others.tagged,
        // Its fields are all `null`: a terrace block reads no tag.
        false,
        others.terrace === true,
        false,
        undefined,
        false,
        draws,
      );
      if (typeof measured === 'string') continue;
      blocks.push(measured);
      placed.add(ring);
    }
  }
  const party = yield* partyWallsOf(blocks);
  const plans: FootprintPlan[] = [];
  for (const [block, measured] of blocks.entries()) {
    yield undefined;
    plans.push(
      planFootprint(
        measured,
        land,
        profile,
        origin,
        seed,
        maxVertices,
        others,
        party.get(block) ?? NO_PARTY_WALLS,
        roofing,
        // #3334, the maintainer's ruling on PR #3343: a city centre's own street front is
        // wrapped too, by the mapped footprints' rule and nothing else of their choices.
        { ...NO_ARCHETYPE, facadeKit },
      ),
    );
  }
  return plans;
}

/** The entry a seeded draw in `[0, 1)` comes to, of `count`. */
function seededEntry(share: number, count: number): number {
  return Math.min(count - 1, Math.floor(share * count));
}

/** Which of a plan's wall and roof paints is its mapped colour — #1792 — which `paintTown` keeps. */
interface PinnedPaint {
  readonly wall: boolean;
  readonly roof: boolean;
  /** #2975: its trim and its door too, so `paintTown` leaves the plan as it is. */
  readonly every?: boolean;
}

/** A fuel station's canopy's paints — #2975: all four its own ({@link FUEL_CANOPY}'s `paint`). */
const CANOPY_PINNED: PinnedPaint = { wall: true, roof: true, every: true };

/** Neither paint is a mapped colour: an untagged plan's, a terraced block's, and `-mapped-paint`. */
const NOT_PINNED: PinnedPaint = { wall: false, roof: false };

/**
 * The paint entry a mapped colour gives a plan's wall or roof — #1792, on the
 * surface and cladding it wears (`building-paint.ts` §`mappedPaintEntry`) — or
 * `undefined` where the footprint carries no colour there.
 */
function mappedPaintOf(
  colour: number | null,
  surface: StructureSurface,
  shingled: boolean,
): number | undefined {
  return colour === null ? undefined : mappedPaintEntry(surface, shingled, colour);
}

/** Which of `plan`'s paints are `building`'s mapped colours — #1792. */
function pinnedPaintOf(plan: FootprintPlan, building: BuildingFeature): PinnedPaint {
  return {
    wall: mappedPaintOf(building.wallColour, plan.surfaces.wall, false) !== undefined,
    roof:
      mappedPaintOf(building.roofColour, plan.surfaces.roof, plan.cladding.roof === 'shingle') !==
      undefined,
  };
}

/** What `paintTown` reads of a plan already painted, to paint the next one off it. */
export type PaintedPlan = Pick<
  FootprintPlan,
  'centroid' | 'surfaces' | 'cladding' | 'paint' | 'kit'
>;

/** `plan`'s paint and what it is on, and none of the rest of it: what a ride keeps — #4829. */
export function paintedPlanOf(plan: FootprintPlan): PaintedPlan {
  const { centroid, surfaces, cladding, paint, kit } = plan;
  return { centroid, surfaces, cladding, paint, kit };
}

/** Whether `kept`'s paints are entries of the lists `plan`'s are: the same surfaces, shingled alike. */
function paintsFit(kept: PaintedPlan, plan: FootprintPlan): boolean {
  return (
    kept.surfaces.wall === plan.surfaces.wall &&
    kept.surfaces.roof === plan.surfaces.roof &&
    (kept.cladding.roof === 'shingle') === (plan.cladding.roof === 'shingle')
  );
}

/** Whether two plans are painted alike: the same surfaces, in the same four paints. */
export function paintedAlike(
  a: Pick<FootprintPlan, 'surfaces' | 'paint'>,
  b: Pick<FootprintPlan, 'surfaces' | 'paint'>,
): boolean {
  return (
    a.surfaces.wall === b.surfaces.wall &&
    a.surfaces.roof === b.surfaces.roof &&
    a.paint.wall === b.paint.wall &&
    a.paint.roof === b.paint.roof &&
    a.paint.trim === b.paint.trim &&
    a.paint.door === b.paint.door
  );
}

/**
 * The entry of `count`, from `start` round, whose nearest wearer is farthest
 * away (`nearest`, infinite for one no neighbour wears): the first free one,
 * and where none is free, the one worn farthest off — so a list that runs out
 * repeats across the street before it repeats next door.
 */
function farthestEntry(start: number, count: number, nearest: (entry: number) => number): number {
  let best = start;
  let farthest = -1;
  for (let step = 0; step < count; step += 1) {
    const entry = (start + step) % count;
    const apart = nearest(entry);
    if (apart === Number.POSITIVE_INFINITY) return entry;
    if (apart > farthest) {
      farthest = apart;
      best = entry;
    }
  }
  return best;
}

/** No building painted before: a route's, planned whole. */
const NONE_PAINTED: ReadonlyMap<number, PaintedPlan> = new Map();

/** A plan already painted within {@link PAINT_NEIGHBOUR_METRES}, and how far off. */
interface Neighbour {
  readonly plan: PaintedPlan;
  readonly apart: number;
}

/** How near the nearest of `near` that `wears` is: infinite where none does. */
function nearestWearer(near: readonly Neighbour[], wears: (plan: PaintedPlan) => boolean): number {
  let least = Number.POSITIVE_INFINITY;
  for (const { plan, apart } of near) if (apart < least && wears(plan)) least = apart;
  return least;
}

/**
 * The town's plans, painted so that no two neighbours match — #1581.
 *
 * In the corridor's order, each plan keeps its seeded paint where no plan
 * already painted within {@link PAINT_NEIGHBOUR_METRES} of it wears it, and
 * otherwise takes the next entry along that none does — or, where every one
 * is worn, the one worn farthest off ({@link farthestEntry}):
 *
 * 1. its **wall** paint, against the neighbours of the same wall surface;
 * 2. its **roof** paint, against those of the same roof surface — since
 *    #1588 a shingled roof's list is the shingles', and it wears `slate`;
 * 3. its **trim** and its **door**, against every neighbour.
 *
 * A list can run out — a street of more brick houses within 30 m than brick
 * has paints — and where one does that entry repeats; but the four together
 * do not: a plan still painted like a neighbour walks its trims and doors
 * until it is not, and there are 42 of those. So **no two plans within 30 m
 * are painted alike** ({@link paintedAlike}) while fewer than 42 neighbours
 * share both its surfaces, which `footprint-buildings.test.ts` holds over the
 * dense town. The order is the corridor's, so the same corridor paints the
 * same town.
 *
 * "Alike" compares the surface and the paint entry, not the cladding the rider
 * sees: shingled and plain slate roofs, or clapboard and plastered walls, with
 * the same entry count as alike. That only over-constrains the choice.
 *
 * Since #1792 a wall or roof paint that is its footprint's mapped colour
 * (`pinned`) is kept wherever it is, so two tagged neighbours in one colour
 * wear it alike; only their trims and doors walk.
 *
 * Since #4829 a building painted already (`before`, by its
 * {@link FootprintPlan.place}) keeps its paint, and the others are painted off
 * it wherever it is in the order, planned here or not.
 */
function* paintTown(
  plans: readonly FootprintPlan[],
  pinned: readonly PinnedPaint[],
  before: ReadonlyMap<number, PaintedPlan> = NONE_PAINTED,
): Steps<FootprintPlan[]> {
  const reach = PAINT_NEIGHBOUR_METRES;
  const cells = new Map<number, PaintedPlan[]>();
  const painted: FootprintPlan[] = [];
  const near: Neighbour[] = [];
  const key = (ix: number, iz: number): number => (ix + 0x8000) * 0x1_0000 + (iz + 0x8000);
  const alike = (each: FootprintPlan): boolean =>
    near.some((other) => paintedAlike(other.plan, each));
  // #3352: the wraps whose wall is a mapped colour's shade, by cell, and a wrap's neighbours.
  const pinnedWraps = new Map<number, FootprintPlan[]>();
  for (const plan of plans) {
    if (plan.kit?.wallShade === undefined) continue;
    const cell = key(Math.floor(plan.centroid.x / reach), Math.floor(plan.centroid.z / reach));
    const list = pinnedWraps.get(cell);
    if (list === undefined) pinnedWraps.set(cell, [plan]);
    else list.push(plan);
  }
  const paintedAt = (plan: PaintedPlan): void => {
    const cell = key(Math.floor(plan.centroid.x / reach), Math.floor(plan.centroid.z / reach));
    const list = cells.get(cell);
    if (list === undefined) cells.set(cell, [plan]);
    else list.push(plan);
  };
  // #4829: what is painted already, but for a building whose surfaces are others now.
  const remade = new Set<number>();
  for (const plan of plans) {
    const kept = plan.place === undefined ? undefined : before.get(plan.place);
    if (kept !== undefined && !paintsFit(kept, plan)) remade.add(plan.place as number);
  }
  for (const [place, kept] of before) if (!remade.has(place)) paintedAt(kept);
  const walled: Neighbour[] = [];
  for (const [index, plan] of plans.entries()) {
    yield undefined;
    const was =
      plan.place === undefined || remade.has(plan.place) ? undefined : before.get(plan.place);
    if (was !== undefined) {
      // Its paint is the whole of it: a free ride has no urban class, so no wrap to shade.
      painted.push({ ...plan, paint: was.paint });
      continue;
    }
    const fixed = pinned[index] ?? NOT_PINNED;
    const ix = Math.floor(plan.centroid.x / reach);
    const iz = Math.floor(plan.centroid.z / reach);
    near.length = 0;
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        for (const other of cells.get(key(ix + dx, iz + dz)) ?? []) {
          const apart = Math.hypot(
            other.centroid.x - plan.centroid.x,
            other.centroid.z - plan.centroid.z,
          );
          if (apart <= reach) near.push({ plan: other, apart });
        }
      }
    }
    const { wall: wallSurface, roof: roofSurface } = plan.surfaces;
    const shingled = plan.cladding.roof === 'shingle';
    const paint: FootprintPaint = {
      // #1792: a mapped colour stays, whoever beside it wears the same.
      wall: fixed.wall
        ? plan.paint.wall
        : farthestEntry(plan.paint.wall, paintsOf(wallSurface)?.length ?? 1, (entry) =>
            nearestWearer(
              near,
              (other) => other.surfaces.wall === wallSurface && other.paint.wall === entry,
            ),
          ),
      roof: fixed.roof
        ? plan.paint.roof
        : farthestEntry(
            plan.paint.roof,
            roofPaintsOf(roofSurface, shingled)?.length ?? 1,
            (entry) =>
              nearestWearer(
                near,
                (other) => other.surfaces.roof === roofSurface && other.paint.roof === entry,
              ),
          ),
      trim: farthestEntry(plan.paint.trim, TRIM_PAINTS.length, (entry) =>
        nearestWearer(near, (other) => other.paint.trim === entry),
      ),
      door: farthestEntry(plan.paint.door, DOOR_PAINTS.length, (entry) =>
        nearestWearer(near, (other) => other.paint.door === entry),
      ),
    };
    // #2975: a canopy keeps all four of its paints, whoever stands beside it.
    const kept = fixed.every === true;
    let candidate: FootprintPlan = kept ? plan : { ...plan, paint };
    const combinations = TRIM_PAINTS.length * DOOR_PAINTS.length;
    for (let step = 1; !kept && alike(candidate) && step < combinations; step += 1) {
      candidate = {
        ...plan,
        paint: {
          ...paint,
          trim: (paint.trim + Math.floor(step / DOOR_PAINTS.length)) % TRIM_PAINTS.length,
          door: (paint.door + step) % DOOR_PAINTS.length,
        },
      };
    }
    // #3352: a wrap's wall is its skin's own list, which the extrusion's entry indexes round,
    // and a pinned wrap's is its mapped colour's nearest of it: so two neighbours whose
    // entries are apart can still be walled in one shade. A wrap not pinned takes the next
    // shade along that no wrap of its skin within reach wears, its extrusion's paint as it is;
    // a pinned one's counted wherever it is in the corridor's order, since it never moves.
    const wrap = candidate.kit;
    if (!kept && wrap !== undefined && wrap.wallShade === undefined) {
      const skin = wrap.style.skin;
      walled.length = 0;
      walled.push(...near);
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          for (const other of pinnedWraps.get(key(ix + dx, iz + dz)) ?? []) {
            const apart = Math.hypot(
              other.centroid.x - plan.centroid.x,
              other.centroid.z - plan.centroid.z,
            );
            if (apart <= reach) walled.push({ plan: other, apart });
          }
        }
      }
      const worn = (shade: number): number =>
        nearestWearer(
          walled,
          (other) =>
            other.kit?.style.skin === skin && kitWallShadeOf(other.kit, other.paint.wall) === shade,
        );
      const own = kitWallShadeOf(wrap, candidate.paint.wall);
      const shade =
        worn(own) === Number.POSITIVE_INFINITY ? own : farthestEntry(own, kitWallCount(skin), worn);
      if (shade !== own) candidate = { ...candidate, kit: { ...wrap, wallShade: shade } };
    }
    paintedAt(candidate);
    painted.push(candidate);
  }
  return painted;
}

/**
 * What #1550's procedural lots read of a corridor (`settlements.ts`
 * §`MappedTown`): every kept plan's footprint, in a grid, and whether a place's
 * land is mapped `commercial`.
 *
 * ⚠️ Takes the plans, never plans them (#1583): `GameView` plans a corridor
 * once, at the press, and hands the same plans here and to #1549's belt, so
 * the first scene frame never pays #1540's 400 ms budget. The town is built
 * at the press too and carried on `SceneInput.mappedTown`.
 *
 * ⚠️ `commercialAt` reads `land-class.ts` §`kindAt`, which tests every
 * land-use polygon's box: so each answer is kept, by the place to the
 * decimetre, and a lot's place is a pure function of the route, so every
 * later frame and lap is a lookup.
 *
 * `urban`, since #1637, is the ride's urban class, built at the press beside
 * the plans: carried on the town for `settlements.ts` §`lotsAt` and
 * `streets.ts` (`MappedTown.urban`).
 *
 * #2660: `overlaps` also meets mapped `railway` land, so no lot stands on a
 * railway. The land stays built-up to the mask, so nothing grows there and
 * no field boundary runs across it; only the lots keep off it.
 */
export function mappedTown(
  corridor: WorldCorridor,
  plans: readonly FootprintPlan[],
  urban?: UrbanClassMap,
): MappedTown {
  // #1588: a lot keeps off a driveway as it does off the house. #2848: and off an apron.
  const index = footprintIndexOf(plans.flatMap(groundRingsOf));
  // #2660: railway land, which is built-up but no place for a house.
  const railways = footprintIndexOf(
    corridor.landUse.flatMap((feature) =>
      feature.layer === 'landuse' && feature.kind === 'railway' && feature.rings[0] !== undefined
        ? [feature.rings[0]]
        : [],
    ),
  );
  // Keyed by decimetre, x then z: two small integers, never a boxed number.
  const commercial = new Map<number, Map<number, boolean>>();
  // #1274: the grounds a chain-link fence stands beside, and its pieces by route.
  const grounds = fencedGrounds(corridor.landUse);
  // #3252: the allotments a timber fence stands beside.
  const boarded = timberFencedGrounds(corridor.landUse);
  // #3320: the gardens a clipped hedge stands beside.
  const hedged = clippedHedgedGrounds(corridor.landUse);
  // Keyed by the profile alone: the pieces' heights also depend on the origin,
  // seed and land, which every caller holds fixed for a whole ride. A caller
  // that varies them for one profile must not share this town.
  const chainLinks = new WeakMap<RouteProfile, readonly ChainLinkPiece[]>();
  const town: MappedTown = {
    // #1637: the ride's urban class, which the lots and the streets read.
    ...(urban === undefined ? {} : { urban }),
    overlaps: (lot) => index.overlaps(lot) || railways.overlaps(lot),
    chainLinkAt(profile, origin, seed, land) {
      const known = chainLinks.get(profile);
      if (known !== undefined) return known;
      const route = {
        profile,
        origin,
        seed,
        land,
        roadside: FIELD_EDGE_LATERAL_METRES,
        piece: BOUNDARY_PIECE_METRES,
        cityCentre: (along: number) => urban?.classAt(along) === 'city-centre',
      };
      // #3252: and the timber fences and the highways' noise barriers, which
      // are fences of the same piece, placed and budgeted as the chain-link is.
      const pieces = [
        ...chainLinkPieces(grounds, route),
        ...timberFencePieces(boarded, route),
        ...noiseBarrierPieces(corridor.streets, route),
        // #3320: and the gardens' clipped hedges, boundaries of the same piece.
        ...clippedHedgePieces(hedged, route),
      ];
      chainLinks.set(profile, pieces);
      return pieces;
    },
    commercialAt(x, z) {
      const column = Math.round(x * 10);
      const row = Math.round(z * 10);
      let rows = commercial.get(column);
      if (rows === undefined) {
        rows = new Map();
        commercial.set(column, rows);
      }
      const known = rows.get(row);
      if (known !== undefined) return known;
      const answer = kindAt(corridor, x, z) === 'commercial';
      rows.set(row, answer);
      return answer;
    },
  };
  return town;
}

/** A plan with no driveway's outline: no ring. */
const NO_RING: Ring = new Float32Array(0);

/** A garage, planned — #1588: its bay of the front, where that is along it, and its driveway. */
interface Garage {
  readonly bay: number;
  /** From the front edge's middle to the bay's, along it. */
  readonly along: number;
  /** The bay's width: the garage door's. */
  readonly width: number;
  /** The drawn ground in front of it, which its door stands on. */
  readonly ground: number;
  readonly plan: DrivewayPlan;
}

/** How far a driveway is held off its own house's walls when it is checked against them: **5 cm**. */
const DRIVEWAY_CHECK_METRES = 0.05;

/**
 * A garage on bay `bay` of a front `length` metres long in `bays` — #1588,
 * with its driveway straight out from the wall to {@link DRIVEWAY}'s `short`
 * of the carriageway's edge, measured at the nearer of its far corners; or
 * none, where the wall does not face the road within {@link DRIVEWAY}'s
 * `longest`, or the driveway would cross any other footprint or its own, or
 * (#1601) a porch already placed in `others.porches`.
 */
export function garageOf(
  front: { readonly length: number; readonly bays: number; readonly bay: number },
  frame: EdgeFrame,
  road: RoadSquare,
  own: {
    readonly ring: Ring;
    readonly others: {
      readonly grid: RingGrid;
      readonly own: number;
      readonly porches?: RingGrid;
    };
  },
  groundAt: (x: number, z: number) => number,
): Garage | undefined {
  const { length, bays, bay } = front;
  const bayWidth = length / bays;
  const along = (bay + 0.5) * bayWidth - length / 2;
  const x = frame.mx + frame.ex * along;
  const z = frame.mz + frame.ez * along;
  const width = bayWidth - 2 * DRIVEWAY.inset;
  const half = width / 2;
  const target = ROAD_WIDTH_METRES / 2 + DRIVEWAY.short;
  const beside: BesideTheRoad = { along: 0, lateral: 0, distance: 0 };
  const gap = (t: number): number => {
    let least = Number.POSITIVE_INFINITY;
    for (const side of [-1, 1]) {
      const px = x + frame.nx * t + frame.ex * half * side;
      const pz = z + frame.nz * t + frame.ez * half * side;
      if (nearestInRoadSquare(road, px, pz, beside)) {
        least = Math.min(least, beside.distance);
      }
    }
    return least - target;
  };
  // Out along the wall's normal by what is left to the road, until it is there.
  let t = 0;
  for (let step = 0; step < 16; step += 1) {
    const left = gap(t);
    if (!Number.isFinite(left)) return undefined;
    if (Math.abs(left) < 0.01) break;
    t += left;
  }
  if (!(t > 0 && t <= DRIVEWAY.longest) || !(Math.abs(gap(t)) < 0.05)) return undefined;
  const plan: DrivewayPlan = {
    x,
    z,
    nx: frame.nx,
    nz: frame.nz,
    ex: frame.ex,
    ez: frame.ez,
    width,
    length: t,
  };
  const checked = drivewayRing({
    ...plan,
    x: x + frame.nx * DRIVEWAY_CHECK_METRES,
    z: z + frame.nz * DRIVEWAY_CHECK_METRES,
    length: t - DRIVEWAY_CHECK_METRES,
  });
  if (
    own.others.grid.meets(checked, own.others.own) ||
    ringsMeet(checked, own.ring) ||
    own.others.porches?.meets(checked, -1) === true
  ) {
    return undefined;
  }
  return { bay, along, width: bayWidth, ground: groundAt(x, z), plan };
}

/** Scratch: the road segments near an awning being placed — #1590. */
const awningSegments: number[] = [];

/** A shop front's seeded draws, each in `[0, 1)` — #1590. */
interface ShopDraws {
  readonly sign: number;
  readonly awning: number;
  readonly paint: number;
  readonly stripes: number;
  readonly depth: number;
  /** #1783: an archetype's awning share in place of {@link AWNING}'s. */
  readonly awningShare?: number;
  /** #1783: a strip front's sign band, the front lowered for it where the room is short. */
  readonly signed?: boolean;
}

/**
 * A shop's front on a front wall `length` long, `room` from the floor to the
 * eaves — #1590, or none where the room is under {@link SHOP_FRONT_PLACE}'s
 * least. The front spans the wall less its `inset` either end, as tall as its
 * `height` or the room less 0.3 m; the sign band over it where it fits under
 * the eaves; and an awning on {@link AWNING}'s share, its depth seeded and
 * shortened 0.1 m at a time while its ring (`(a, n)` corners in the wall's
 * frame) is not `clear`, and none below its least.
 */
export function shopOf(
  length: number,
  room: number,
  clear: (corners: readonly (readonly [number, number])[]) => boolean,
  draws: ShopDraws,
): ShopPlan | undefined {
  const tallest = Math.min(SHOP_FRONT_PLACE.height, room - 0.3);
  // #1783: a strip front keeps its sign band, its front lowered under it, no lower than its least.
  const banded = room - 0.05 - SIGN_BAND.gap - SIGN_BAND.height;
  const lowered = draws.signed === true && banded < tallest && banded >= SIGNED_FRONT_LEAST - 1e-9;
  const height = lowered ? banded : tallest;
  if (height < (lowered ? SIGNED_FRONT_LEAST - 1e-9 : SHOP_FRONT_PLACE.least)) return undefined;
  const width = length - 2 * SHOP_FRONT_PLACE.inset;
  const sign =
    height + SIGN_BAND.gap + SIGN_BAND.height <= room - 0.05 + 1e-9 ? SIGN_BAND.height : 0;
  let awning = 0;
  if (draws.awning < (draws.awningShare ?? AWNING.share)) {
    const half = width / 2 - AWNING.inset;
    const { least, most } = AWNING.depth;
    for (
      let depth = least + (most - least) * draws.depth;
      depth >= AWNING.leastDepth - 1e-9;
      depth -= 0.1
    ) {
      const ring = [
        [-half, 0.05],
        [half, 0.05],
        [half, depth],
        [-half, depth],
      ] as const;
      if (clear(ring)) {
        awning = depth;
        break;
      }
    }
  }
  return {
    width,
    height,
    sign,
    signPaint: seededEntry(draws.sign, SIGN_PAINTS.length),
    awning,
    awningPaint: seededEntry(draws.paint, AWNING_PAINTS.length),
    striped: draws.stripes < AWNING_STRIPED_SHARE,
  };
}

/**
 * Makes `triangles`' {@link PORCH_ROLES} written the first time any of them is
 * read — #1589 — by `write`, once, and kept: every later read is the same
 * array. @see FootprintPlan.triangles
 */
function porchOnRead(
  triangles: Record<FootprintRole, Float32Array>,
  write: () => Record<'porch' | 'porch-roof' | 'porch-trim', TriangleFloats>,
): void {
  let written: Record<'porch' | 'porch-roof' | 'porch-trim', Float32Array> | undefined;
  const read = (): typeof written & object => {
    if (written === undefined) {
      const floats = write();
      written = {
        porch: floats.porch.taken(),
        'porch-roof': floats['porch-roof'].taken(),
        'porch-trim': floats['porch-trim'].taken(),
      };
    }
    return written;
  };
  for (const role of PORCH_ROLES) {
    Object.defineProperty(triangles, role, { enumerable: true, get: () => read()[role] });
  }
}

/** What a plan is kept off, and what it is planned beside. @see planFootprint */
interface PlanNeighbours {
  readonly grid: RingGrid;
  readonly own: number;
  readonly porches: RingGrid;
  readonly driveways: RingGrid;
  readonly tagged: TaggedNeighbours | undefined;
  /** #1637: a city centre's terraced block, which is commercial whatever the land under it. */
  readonly terrace?: boolean;
}

/**
 * The use each mapped building family is planned as — #1791, overriding
 * {@link footprintUse}'s guess from the land: a garage and a shed stand on a
 * home's land and are no home ({@link planFootprint} gives them no house
 * feature), a barn is a farm building, a church or a school `civic`.
 */
const FAMILY_USE: Readonly<Record<BuildingFamily, FootprintUse>> = {
  house: 'residential',
  bungalow: 'residential',
  terrace: 'residential',
  apartments: 'residential',
  residential: 'residential',
  garage: 'residential',
  shed: 'residential',
  barn: 'farmland',
  'pole-building': 'farmland',
  commercial: 'commercial',
  industrial: 'industrial',
  civic: 'civic',
};

/**
 * The mapped families a POI's class is read over — #2975: none (an untyped
 * footprint), a shop or an office, a warehouse, and a block of flats, whose
 * ground floor a shop or a café may be. A mapped house, bungalow or terrace
 * keeps its look — a hairdresser in a front room is no shop front — and so
 * do a garage, a shed, a barn and a civic block.
 */
const POI_FAMILIES: ReadonlySet<BuildingFamily | undefined> = new Set([
  undefined,
  'commercial',
  'industrial',
  'residential',
  'apartments',
]);

/**
 * A footprint that passed the placement rules, measured — #1635: the first
 * half of a plan, so every kept footprint's ring and eaves are known before
 * any is built, and a party wall can be found between two of them
 * ({@link partyWallsOf}).
 */
interface Measured {
  readonly building: BuildingFeature;
  readonly centroid: { readonly x: number; readonly z: number };
  /** The outer ring as drawn: rule 6's simplification. */
  readonly drawn: Ring;
  /** The road near it. */
  readonly road: RoadSquare;
  readonly urbanClass: UrbanClass;
  readonly lowest: number;
  readonly area: number;
  readonly part: boolean;
  readonly use: FootprintUse;
  /** #1791: what its mapped building type draws it as, or `undefined` untyped (or the lever off). */
  readonly family: Exclude<BuildingFamily, 'residential'> | undefined;
  /** #2023: whether {@link family} was inferred from an untagged footprint. */
  readonly inferred: boolean;
  /** #2975: the shop, café or fuel station its POI makes it, where that is read. */
  readonly poi: PoiClass | undefined;
  /** #2975: whether it is a fuel station's canopy, drawn open ({@link FUEL_CANOPY}). */
  readonly canopy: boolean;
  readonly storeys: number;
  readonly wallHeight: number;
  /** #1790: how tall a storey of its windows is ({@link storeyMetresOf}). */
  readonly storey: number;
  readonly base: number;
  /** #4643: {@link FootprintPlan.ground}. */
  readonly ground: number;
  readonly floor: number;
  readonly eaves: number;
  /** #2902: the seed its own choices are drawn from, which may not be the ground's. */
  readonly draws: number;
  /** #4870: whether the ground under it falls further than a house may stand on. */
  readonly steep: boolean;
}

/**
 * A footprint as {@link heldParts} reads it, planned or, `each` absent,
 * dropped. Of the dropped only the parts whose height is mapped: a building's
 * outline goes round its overhangs too, and stands under none of them.
 */
function pieceOf(building: BuildingFeature, each: Measured | undefined): Piece | undefined {
  const [outline, ...holes] = building.rings;
  if (each !== undefined) {
    const { drawn, part, ground, base, eaves, floor, steep } = each;
    // A part whose `min_height` is nought stands on the ground.
    const kind = part && base > ground ? 'raised' : 'foot';
    const level = part ? ground : floor - PLINTH_TOP_METRES;
    return { outline: drawn, holes, kind, ground, level, steep, base, top: eaves };
  }
  const { heightMetres, minHeightMetres } = building;
  if (building.kind !== 'building_part' || outline === undefined || heightMetres === null) {
    return undefined;
  }
  return {
    outline,
    holes,
    kind: 'dropped',
    ground: 0,
    base: minHeightMetres ?? 0,
    top: heightMetres,
  };
}

/**
 * A raised part as {@link heldParts} says it is drawn: measured again, as if
 * the map gave the base it is brought down to, and on the ground of what it
 * stands on.
 */
function asHeld(
  each: Measured,
  { on, ground, lift }: Held,
  measure: (building: BuildingFeature) => Measured | string,
): Measured | undefined {
  const lowered =
    lift === each.base - each.ground
      ? each
      : measure({
          ...each.building,
          heightMetres: each.eaves - each.ground,
          minHeightMetres: on === undefined ? null : lift,
        });
  if (typeof lowered === 'string') return undefined;
  if (on === undefined) return lowered;
  const base = ground + lift;
  return { ...lowered, ground, base, floor: base, eaves: base + lowered.wallHeight };
}

/**
 * Whether `wet` holds anywhere along `ring`'s outline, read every
 * `waterways.ts` §`OPEN_WATER_STEP_METRES` along each edge — #3595. Water the
 * scene draws that meets a footprint's inside meets its outline: a stream's
 * surface runs out to `waterways.ts` §`STREAM_REACH_METRES` and a lake or a
 * channel is longer than a footprint the map draws across one.
 */
function outlineOnOpenWater(ring: Ring, wet: (x: number, z: number) => boolean): boolean {
  return alongOutline(ring, OPEN_WATER_STEP_METRES, wet);
}

/** Whether `at` holds anywhere along `ring`'s outline, asked at least every `metres` until it does. */
function alongOutline(ring: Ring, metres: number, at: (x: number, z: number) => boolean): boolean {
  for (let to = 0, before = ring.length - 2; to + 1 < ring.length; before = to, to += 2) {
    const ax = ring[before] as number;
    const az = ring[before + 1] as number;
    const dx = (ring[to] as number) - ax;
    const dz = (ring[to + 1] as number) - az;
    const steps = Math.ceil(Math.hypot(dx, dz) / metres);
    // From the edge's start, its end being the next edge's start.
    for (let step = 0; step < steps; step += 1) {
      if (at(ax + (dx * step) / steps, az + (dz * step) / steps)) return true;
    }
  }
  return false;
}

/**
 * The road a footprint within `radius` of `centroid` is beside, and where on
 * it `centroid` is nearest, into `beside`; none past {@link GROUND_REACHES}.
 */
function roadBeside(
  profile: RouteProfile,
  origin: CorridorOrigin,
  { x, z }: { readonly x: number; readonly z: number },
  radius: number,
  beside: BesideTheRoad,
): RoadSquare | undefined {
  const road = drawnRoadPoints(profile, origin);
  return GROUND_REACHES.some((reach) => nearestOnWholeRoad(road, x, z, reach, beside))
    ? roadSquareNear(profile, origin, x, z, beside.distance + 2 * radius + 1)
    : undefined;
}

/** One footprint, measured, or the verdict that dropped it: rules 1 to 6 and its height. */
function measureFootprint(
  building: BuildingFeature,
  corridor: WorldCorridor,
  land: LandClassMask,
  urban: UrbanClassMap | undefined,
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  maxVertices: number,
  // #2973: the streets drawn beside the route, which rule 3b keeps it off.
  streets: NearbyStreets,
  tagged: TaggedNeighbours | undefined,
  // #1790: whether its mapped `building:levels` is read (`-mapped-roof-shape` off).
  mapped: boolean,
  // #1637: a city centre's terraced block, commercial whatever the land under it.
  terrace = false,
  // #1791: whether its mapped building type is read.
  typed = false,
  // #2023: what an untagged footprint is inferred against, and its index in the corridor.
  inference?: { readonly untagged: Untagged; readonly own: number },
  // #2975: whether its POI class is read (`-map-pois` off).
  pois = false,
  // #2902: the seed its own choices are drawn from; the ground's `seed` unless given.
  draws = seed,
): Measured | Exclude<FootprintVerdict, 'kept'> {
  const outer = building.rings[0];
  if (outer === undefined || outer.length < 6) return 'too-small';
  const centroid = centroidOf(outer);

  // 2. The land: the centroid and every vertex the map drew. #2657: a
  // protected area's boundary (a national forest round a whole town) is not
  // a wood, so a footprint on it is built — ADR 0054's 2026-11-15 amendment.
  // #2754: a beach inside a park is a beach, and still inside the park.
  // #2696 (ADR 0054's entry of 2026-11-19, proposed): a park that is a yard
  // — a garden, a lawn, a village green, allotments — drops no footprint.
  const excluded = (x: number, z: number): boolean => {
    const here = land.classAt(x, z);
    if (here === 'bare') return insidePark(corridor, x, z);
    if (here === 'park') return !land.protectedArea(x, z) && parkProperNear(corridor, x, z);
    return (here === 'wood' || here === 'water') && !land.protectedArea(x, z);
  };
  if (excluded(centroid.x, centroid.z)) return 'on-excluded-land';
  for (let i = 0; i + 1 < outer.length; i += 2) {
    if (excluded(outer[i] as number, outer[i + 1] as number)) return 'on-excluded-land';
  }

  // 6, ahead of its turn: the ring the rules below measure is the one drawn.
  const drawn = simplifyRing(outer, FOOTPRINT_SIMPLIFY_METRES, maxVertices);
  // #3595: and mapped water anywhere under what is drawn. Its corners on each
  // bank of a narrow river, and none in it, and it was built across the river.
  if (ringMeetsWater(land, drawn)) return 'on-excluded-land';
  const radius = radiusAbout(drawn, centroid.x, centroid.z);

  // 3. The road: every stretch of it near enough to matter, which is none where the nearest is
  // further from the centroid than the ring's furthest vertex and the clearance.
  const beside: BesideTheRoad = { along: 0, lateral: 0, distance: 0 };
  const near = roadBeside(profile, origin, centroid, radius, beside);
  const clear = radius + ROAD_CLEARANCE_METRES;
  if (near !== undefined && beside.distance <= clear) {
    const { x, z } = centroid;
    const road = roadSegmentsNear(profile, origin, x, z, clear, nearSegments);
    if (nearSegments.length > 0 && ringToRoad(drawn, road, nearSegments) < ROAD_CLEARANCE_METRES) {
      return 'on-road';
    }
  }
  // 3b. #2973: and every mapped street drawn beside it.
  if (onNearbyStreet(streets, drawn, NEARBY_STREET_STRUCTURE_MARGIN_METRES)) return 'on-street';

  // 4. The ground, beside the stretch of road each point is nearest. The
  // nearest stretch to any vertex is within the centroid's distance and twice
  // the radius of the centroid, so one square of cells serves them all.
  // Farther from the road than any tile of a corridor can be: no ground to stand on.
  if (near === undefined) return 'too-steep';
  // #1633: the stretch of route the centroid is beside, before `beside` is reused.
  const urbanClass = urban?.classAt(beside.along) ?? 'unknown';
  // #3140: and, on a route that rides a road twice, the ground of the other
  // pass beside the same point, which is the ground drawn there while the
  // rider is on that pass (@see groundOfAnotherPass).
  const twice = ridesARoadTwice(profile);
  let lowest = Number.POSITIVE_INFINITY;
  let highest = Number.NEGATIVE_INFINITY;
  // The most the two passes' ground differs by at one place, metres.
  let passes = 0;
  /** The ground at a place, and the higher of two passes'. */
  const groundAt = (x: number, z: number): number => {
    nearestInRoadSquare(near, x, z, beside);
    const own = terrainHeightAt(profile, origin, seed, beside.along, beside.lateral, land);
    lowest = Math.min(lowest, own);
    highest = Math.max(highest, own);
    if (!twice || !groundOfAnotherPass(near, x, z, beside, otherPass)) return own;
    const theirs = terrainHeightAt(profile, origin, seed, otherPass.along, otherPass.lateral, land);
    lowest = Math.min(lowest, theirs);
    highest = Math.max(highest, theirs);
    passes = Math.max(passes, Math.abs(own - theirs));
    return Math.max(own, theirs);
  };
  groundAt(centroid.x, centroid.z);
  for (let i = 0; i + 1 < drawn.length; i += 2) {
    groundAt(drawn[i] as number, drawn[i + 1] as number);
  }
  if (highest - lowest > groundRangeOf(building, mapped)) return 'too-steep';
  const steep = highest - lowest > FOOTPRINT_MAX_GROUND_RANGE_METRES;
  // #4870: a tower on a slope has its ground floor at the ground before its door, and its
  // foot under the lowest ground anywhere along its outline, which may be between its corners.
  let level = highest;
  if (steep) {
    let round = 0;
    for (let i = 0, j = drawn.length - 2; i + 1 < drawn.length; j = i, i += 2) {
      round += Math.hypot(
        (drawn[i] as number) - (drawn[j] as number),
        (drawn[i + 1] as number) - (drawn[j + 1] as number),
      );
    }
    alongOutline(drawn, Math.max(TOWER_GROUND_STEP_METRES, round / TOWER_GROUND_READS), (x, z) => {
      groundAt(x, z);
      return false;
    });
    // #3140: and no more of it than a house's may be between two passes of the road, each of
    // which draws the ground under it at its own height.
    if (passes > FOOTPRINT_MAX_GROUND_RANGE_METRES) return 'too-steep';
    const front = doorEdgeOf(drawn, near);
    const at = front === undefined ? undefined : edgeFrameOf(drawn, front.edge);
    level = groundAt(at?.mx ?? centroid.x, at?.mz ?? centroid.z);
  }
  // #2728: rule 2 again, over the water the scene DRAWS — a mapped lake's shores are
  // smoothed and its surface reaches past them, so mapped land can be under drawn
  // water, and a house there stood in it on the lake bed.
  const ways = waterways(profile, seed, land);
  const wet = (x: number, z: number): boolean => {
    nearestInRoadSquare(near, x, z, beside);
    return onOpenWater(ways, profile, beside.along, beside.lateral);
  };
  if (ways.lakes.length + ways.crossings.length > 0) {
    if (wet(centroid.x, centroid.z)) return 'on-excluded-land';
    // #3595: whether any water is near enough along the road to meet its outline.
    let near = openWaterNear(ways, profile, beside.along, radius);
    for (let i = 0; i + 1 < outer.length; i += 2) {
      if (wet(outer[i] as number, outer[i + 1] as number)) return 'on-excluded-land';
      near ||= openWaterNear(ways, profile, beside.along, radius);
    }
    // #3595: and every point of the drawn outline, not only its corners: a
    // mapped stream's channel is a metre or three across, and passed between them.
    if (near && outlineOnOpenWater(drawn, wet)) return 'on-excluded-land';
  }

  // 5. The size, as mapped.
  const area = footprintArea(building.rings);
  if (area < FOOTPRINT_MIN_AREA) return 'too-small';
  if (area > FOOTPRINT_MAX_AREA) return 'too-large';

  // The shape.
  // Rule 1: only a `building_part` stands on its `min_height`.
  const raised = building.kind === 'building_part' ? building.minHeightMetres : null;
  const part = raised !== null;
  const minHeight = raised ?? 0;
  const span =
    building.heightMetres === null ? null : Math.max(0, building.heightMetres - minHeight);
  const landClass = land.classAt(centroid.x, centroid.z);
  // #1791: what its mapped type draws it as, which overrides the land's guess. #2023: or,
  // untagged, what it is inferred to be — never over a mapped type.
  const mappedFamily = typed
    ? buildingFamilyOf(building.buildingType, building.landmark)
    : undefined;
  // #2975: a shop, a café or a fuel station the map's POIs put in it is commercial, over the
  // land's guess and over any inference, but never over a mapped home, outbuilding, farm
  // building or civic block ({@link POI_FAMILIES}).
  const poi =
    pois && !part && building.poi !== undefined && POI_FAMILIES.has(mappedFamily)
      ? building.poi
      : undefined;
  const kind =
    poi !== undefined
      ? { family: 'commercial' as const, inferred: false }
      : inference === undefined
        ? { family: mappedFamily, inferred: false }
        : footprintKindOf(
            mappedFamily,
            // A `building_part` stands inside its building and is never inferred a type of its own.
            mappedFamily === undefined && building.kind === 'building'
              ? inference.untagged.cuesOf(inference.own, outer, area, urbanClass)
              : undefined,
            inference.untagged.rules,
          );
  const typedFamily = kind.family;
  // #1637: a terraced block is a shop below and flats above, on any land.
  const use: FootprintUse = terrace
    ? 'commercial'
    : typedFamily !== undefined
      ? FAMILY_USE[typedFamily]
      : footprintUse(landClass, kindAt(corridor, centroid.x, centroid.z));
  const share = (stream: number): number => footprintShare(draws, centroid.x, centroid.z, stream);
  // #1790: a mapped `building:levels` is the storey count. Not a part's, which counts from the
  // ground, not from its `min_height`, and whose `building:min_level` the tile does not carry.
  const levels = mapped && !part ? levelsOf(building.levels) : null;
  // #1634: a mapped height is P-10's and #1629's; an untagged one is chosen — since #1791
  // one storey for a mapped garage or shed. A mapped `building:levels` (#1790) or height wins
  // over the type's one storey: the tag is the building's own, the type's storey a default.
  const storeys =
    levels !== null
      ? levels
      : span !== null
        ? storeysFor(span)
        : typedFamily === 'garage' || typedFamily === 'shed'
          ? 1
          : untaggedStoreys(
              urbanClass,
              use,
              area,
              urbanClass === 'unknown' ? undefined : tagged?.medianNear(centroid.x, centroid.z),
              share(STREAM_STOREYS),
            );
  const family = typedFamily === undefined ? undefined : resolvedFamily(typedFamily, storeys, area);
  const wallHeight = span !== null && span > 0 ? span : storeys * STOREY_METRES;
  const storey = levels === null ? STOREY_METRES : storeyMetresOf(wallHeight, levels);
  const base = part ? lowest + minHeight : lowest - FOUNDATION_METRES;
  const floor = part ? base : level + PLINTH_TOP_METRES;
  return {
    building,
    centroid,
    drawn,
    road: near,
    urbanClass,
    lowest,
    area,
    part,
    use,
    family,
    inferred: kind.inferred,
    poi,
    // #2975: an untyped footprint a fuel POI is matched to is its forecourt's canopy.
    canopy:
      poi === 'fuel' &&
      building.buildingType === null &&
      building.landmark === null &&
      area <= FUEL_CANOPY.maxArea,
    storeys,
    wallHeight,
    storey,
    base,
    ground: part ? lowest : base,
    floor,
    eaves: floor + wallHeight,
    draws,
    steep,
  };
}

/**
 * How a plan's roof may be split — #1660: `split`, the product's, roofs an L,
 * T, U or Z over its rectangles ({@link rectanglesOf}); `flat` is the
 * fallback for a split roof that would not fit the caps.
 */
interface RoofSplitting {
  readonly split: boolean;
  readonly flat: boolean;
  /**
   * #1785: which roof variant a pitched roof wears — its archetype's, on its
   * seeded share; the one named, on every pitched roof; or, `off` and absent,
   * none: the lever, and a variant's retry over a cap.
   */
  readonly variants?: 'off' | 'archetype' | Exclude<RoofVariant, 'plain'>;
  /** #1790: whether the footprint's mapped `roof:*` tags set its roof; absent, they do not. */
  readonly mapped?: boolean;
  /**
   * #1790: the plain gable or hip, whatever the tag or the archetype asks — a
   * variant's, and a mapped one's, retry over a cap.
   */
  readonly plain?: boolean;
}

/** The planner's switches — the realistic page's levers; the product takes the defaults. */
export interface FootprintPlanOptions {
  /**
   * #2902: the seed every plan's own choices are drawn from — its roof, its
   * storeys, its cladding and paint; absent, the route's ({@link scatterSeed}).
   * The ground it stands on is always read with the route's, which is the
   * seed the scene draws that ground with. An open-world ride passes its start
   * frame's (`scatter.ts` §`frameSeed`): its view, and so the view's seed,
   * changes as it is ridden, and a building already drawn must not change.
   */
  readonly seed?: number;
  /**
   * #1660: L-, T-, U- and Z-shaped footprints pitched over their 2–3
   * rectangles; `true` by default. Off is `main`'s rule, every footprint below
   * {@link FOOTPRINT_GABLE_MIN_RECTANGULARITY} flat (`?levers=-split-roofs`).
   */
  readonly splitRoofs?: boolean;
  /**
   * #1782: a residential footprint's US house archetype (`house-archetypes.ts`)
   * setting its features together; `true` by default. Off plans every
   * footprint by `main`'s independent shares (`?levers=-house-archetypes`).
   */
  readonly houseArchetypes?: boolean;
  /**
   * #1785: an archetype's roof variant — a gambrel, a saltbox, a half-hipped or
   * a side-hipped roof — on its share of the archetype's footprints; `true` by
   * default. Off, no variant is chosen and every plan is as before
   * (`?levers=-roof-variants`).
   */
  readonly roofVariants?: boolean;
  /**
   * #1785: the variant every pitched roof wears, whatever its archetype, while
   * `roofVariants` is on — the way in for #1656's probes, which a mapped `roof:shape` (#1790, `MAPPED_ROOFS`) overrides, and for
   * the shapes' tests; absent, each archetype's own.
   */
  readonly roofVariant?: Exclude<RoofVariant, 'plain'>;
  /**
   * #1786: an archetype's called-for dormers — two gabled ones on a Cape, a
   * hipped one on a Foursquare, a shed one on a bungalow; `true` by default.
   * Off, every dormer is #1588's, and every plan as before
   * (`?levers=-dormer-variants`).
   */
  readonly dormerVariants?: boolean;
  /**
   * #1784: an archetype's own eaves — wide on a bungalow and a Foursquare,
   * tight on a Cape — and its full-width front porch on a Foursquare, a
   * bungalow and a farmhouse; `true` by default. Off, every plan is as before
   * (`?levers=-archetype-porches`).
   */
  readonly archetypePorches?: boolean;
  /**
   * #1783: a commercial or multi-family footprint's archetype — a brick
   * main-street block, a strip front, a garden apartment
   * (`building-archetypes.ts`) — setting its cladding, roof, ground floor and
   * upper windows together; `true` by default. Off, every plan is as before
   * (`?levers=-commercial-archetypes`).
   */
  readonly commercialArchetypes?: boolean;
  /**
   * #1791: a footprint's mapped `building_type` and `landmark`
   * (`building-types.ts`) deciding what it is drawn as, over the land-use
   * guess; `true` by default. Off, every footprint is planned as untyped,
   * as before (`?levers=-building-type`).
   */
  readonly buildingTypes?: boolean;
  /**
   * #1790: each footprint's mapped `roof:shape`, `roof:orientation`,
   * `roof:direction`, `building:levels` and `roof:levels`, where #1789 carries
   * them, setting its roof and its storeys; `true` by default. Off, every tag
   * is ignored and every plan is as before (`?levers=-mapped-roof-shape`).
   */
  readonly mappedRoofShape?: boolean;
  /**
   * #2021: a mapped place of worship — the `worship` landmark, or a church, a
   * chapel or a cathedral — given a steeple ({@link STEEPLE}) at the end of
   * its long axis away from its front door; `true` by default, and only while
   * `buildingTypes` is on. Off, every one is #1791's plain civic block, as
   * before (`?levers=-steeples`).
   */
  readonly steeples?: boolean;
  /**
   * #2023: an untagged footprint inferred a garage or a shed from its size,
   * shape, a house beside it and its setback from the street
   * ({@link footprintKindOf}), and drawn as #1791's; `true` by default, and
   * only while `buildingTypes` is on. Off, every untagged footprint is planned
   * as before (`?levers=-inferred-outbuildings`).
   */
  readonly inferredOutbuildings?: boolean;
  /**
   * #2024: an untagged footprint on a rural stretch inferred a barn — a
   * gambrel or a steep-gabled plank barn, by a seeded share — or over
   * {@link POLE_BUILDING_MIN_AREA} m² a metal pole building
   * ({@link footprintKindOf}); `true` by default, and only while
   * `buildingTypes` is on. Off, every untagged footprint is planned as before
   * (`?levers=-inferred-barns`).
   */
  readonly inferredBarns?: boolean;
  /**
   * #2026: an untagged footprint of 1 000 m² or more on a village or town
   * stretch, within 50 m of a primary, secondary or tertiary street, inferred
   * commercial ({@link footprintKindOf}) and drawn as #1791's mapped shop;
   * `true` by default, and only while `buildingTypes` is on. Off, every such
   * footprint is planned as before (`?levers=-inferred-commercial`).
   */
  readonly inferredCommercial?: boolean;
  /**
   * #2975: a footprint the map's POIs make a shop, a café or a fuel station
   * (`map-features` §`matchPoisToBuildings`) planned as a shop — #1590's
   * shop front, sign band and, on a café always, an awning — and a fuel
   * station's untyped footprint drawn as its open canopy
   * ({@link FUEL_CANOPY}); `true` by default.
   * Off, the class is ignored and every plan is as before
   * (`?levers=-map-pois`).
   */
  readonly mappedPois?: boolean;
  /**
   * #1792: each footprint's mapped `building:colour`, `roof:colour`,
   * `building:material` and `roof:material`, where #1789 carries them,
   * painting and cladding it on the belt's own surfaces and paints
   * ({@link MAPPED_WALL_SURFACES}, {@link MAPPED_ROOF_SURFACES},
   * `building-paint.ts` §`mappedPaintEntry`); `true` by default. Off, the four
   * tags are ignored and every plan is as before (`?levers=-mapped-paint`).
   */
  readonly mappedPaint?: boolean;
  /**
   * #1793: a mapped house's `startYear`, where #1789 carries it, narrowing its
   * archetype to those of its era (`house-archetypes.ts` §`ARCHETYPE_ERAS`),
   * and ignored where it would leave none; `true` by default, and only while
   * `houseArchetypes` is on. Off, the year is ignored and every plan is as
   * before (`?levers=-start-year`).
   */
  readonly mappedStartYear?: boolean;
  /**
   * #1794: a mapped place of worship whose footprint holds one drawn as a
   * church — a nave under a steep gable with #2021's tower and spire
   * (`mapped-landmarks.ts`); `true` by default, and only while `buildingTypes`
   * and `steeples` are on. Off, every one is planned as before
   * (`?levers=-landmark-churches`).
   */
  readonly landmarkChurches?: boolean;
  /**
   * #1795: a mapped town hall or school whose footprint holds one drawn as
   * itself (`mapped-landmarks.ts`): a symmetrical brick block under a cupola,
   * its entry under a posted canopy, or a brick school in a regular rhythm;
   * `true` by default, and only while `buildingTypes` is on. Off, every one is
   * #1791's civic block, as before (`?levers=-landmark-civic`).
   */
  readonly landmarkCivic?: boolean;
  /**
   * #3251: a footprint's house model chosen by its setting — a modern one
   * beside a village, town or city-centre stretch, a traditional one on
   * farmland and beside a rural or unclassed stretch (`house-models.ts`
   * §`houseStyleOf`); `true` by default. Off, a footprint takes any model
   * that fits it, as before (`?levers=-house-styles`).
   */
  readonly houseStyles?: boolean;
  /**
   * The models a footprint is FITTED from; absent, `house-models.ts`
   * §`HOUSE_MODELS`. A set may restyle or leave out the committed models and
   * may not add one: the model chosen is placed as the committed model of
   * its id (`house-models.ts` §`houseModelIndexOf`), so a plan's
   * `model.model` is always a place in `HOUSE_MODELS`, which is what the
   * renderer draws, whatever set was passed.
   *
   * @test-facing a test's own set, so the choice by setting (#3251) is held
   * with modern models while the committed set has traditional ones only
   */
  readonly houseModels?: readonly HouseModel[];
  /**
   * #3334: a shop, a retail strip, an office or a townhouse beside a town's or
   * a city centre's street wrapped in the downtown kit's facade pieces
   * (`facade-kit.ts`); `true` by default. Off, no plan has a
   * {@link FootprintPlan.kit} and every plan is as before
   * (`?levers=-facade-kit`).
   */
  readonly facadeKit?: boolean;
  /**
   * #2848: a paved apron before a mapped commercial footprint's front, from
   * its wall to the kerb, where no footway is mapped before it
   * (`shop-aprons.ts`); `true` by default. Off, no plan has one and every
   * plan is as before (`?levers=-shop-aprons`).
   */
  readonly shopAprons?: boolean;
  /**
   * #2973: rule 3b, every footprint kept off the mapped streets drawn beside
   * the route (`nearby-streets.ts`); `true` by default. Off, none is dropped
   * for one, every plan as before (`?levers=-nearby-streets`, which draws no
   * nearby street either).
   */
  readonly nearbyStreets?: boolean;
  /**
   * #4829: which of the corridor's buildings are planned, by their place in it;
   * absent, every one. The others are still there to plan beside: a house is
   * no garage's neighbour the less for being planned another time, and a wall
   * it shares is a party wall.
   */
  readonly only?: ReadonlySet<number>;
  /**
   * #4829: how the corridor's buildings that were planned before are painted,
   * by their place in it: each keeps its paint, and the others are painted off
   * theirs as off a neighbour's. Read with {@link placed}.
   */
  readonly painted?: ReadonlyMap<number, PaintedPlan>;
  /** #4829: whether each plan says which building it is ({@link FootprintPlan.place}). */
  readonly placed?: boolean;
}

/**
 * The rectangle a mapped roof's ridge runs along — #1790: `rectangle` as it
 * is, or turned a right angle so that its long axis is across the footprint.
 * `roof:direction`, the way the main slope faces, wins: the ridge runs across
 * it, along whichever of the rectangle's axes is nearer square to it, and on a
 * tie along the long side. Without it `roof:orientation=across` turns it, and
 * `along` or nothing keeps it.
 */
export function roofTurnedOf(
  rectangle: Rectangle,
  building: Pick<BuildingFeature, 'roofOrientation' | 'roofDirectionDegrees'>,
): Rectangle {
  const { cx, cz, ux, uz, halfLong, halfShort } = rectangle;
  const facing = downSlopeOf(building.roofDirectionDegrees);
  const turned =
    facing === undefined
      ? building.roofOrientation === 'across'
      : Math.abs(facing[0] * ux + facing[1] * uz) > Math.abs(-facing[0] * uz + facing[1] * ux);
  return turned ? { cx, cz, ux: -uz, uz: ux, halfLong: halfShort, halfShort: halfLong } : rectangle;
}

/**
 * The way a mapped `roof:direction` faces, as a unit `(x, z)` in local metres
 * — `x` west and `z` north, as `map-features` lays them — or none.
 */
function downSlopeOf(degrees: number | null): readonly [x: number, z: number] | undefined {
  if (degrees === null) return undefined;
  const radians = (degrees * Math.PI) / 180;
  return [-Math.sin(radians), Math.cos(radians)];
}

/**
 * Whether a plan is given its archetype — #1782 — and how many of
 * `house-archetypes.ts` §`ARCHETYPE_DROPS` it has given up to fit the caps.
 */
interface ArchetypeChoice {
  readonly on: boolean;
  readonly dropped: number;
  /** #1786: whether its called-for dormers are built (`-dormer-variants` off), or #1588's. */
  readonly dormers?: boolean;
  /** #1784: whether its own eaves and porch width are built (`-archetype-porches` off), or #1589's. */
  readonly porches?: boolean;
  /** #1783: whether a commercial or multi-family footprint is given its archetype (`-commercial-archetypes` off). */
  readonly buildings?: boolean;
  /** #2021: whether a mapped place of worship is given its steeple (`-steeples` off). */
  readonly steeples?: boolean;
  /** #1792: whether its mapped colours and materials paint and clad it (`-mapped-paint` off). */
  readonly mappedPaint?: boolean;
  /** #1793: whether its mapped start year narrows its archetype (`-start-year` off). */
  readonly startYear?: boolean;
  /** #1794: whether a mapped place of worship is drawn as a church (`-landmark-churches` off). */
  readonly churches?: boolean;
  /** #1795: whether a mapped town hall or school is drawn as one (`-landmark-civic` off). */
  readonly civicLandmarks?: boolean;
  /** #3251: whether its house model is chosen by its setting (`-house-styles` off). */
  readonly houseStyles?: boolean;
  /** #3251: the models it may be drawn as; absent, `HOUSE_MODELS`. */
  readonly houseModels?: readonly HouseModel[] | undefined;
  /** #3334: whether it is wrapped in the downtown kit's facade pieces (`-facade-kit` off). */
  readonly facadeKit?: boolean;
}

/** No archetype: a terraced block's, which is commercial, and `-house-archetypes`. */
const NO_ARCHETYPE: ArchetypeChoice = { on: false, dropped: 0 };

/** #1791: the one archetype a mapped `bungalow` admits. */
const BUNGALOW_ONLY = ['bungalow'] as const;

/** #1791: the features of the mapped families no archetype sets; the rest keep their shares. */
const TYPED_FEATURES: Partial<Record<BuildingFamily, ArchetypeFeatures>> = {
  garage: OUTBUILDING_FEATURES,
  shed: OUTBUILDING_FEATURES,
  barn: BARN_FEATURES,
  'pole-building': POLE_BUILDING_FEATURES,
  civic: CIVIC_FEATURES,
};

/** A feature's share: an archetype's own, or where it is `seeded`, the independent one. */
function shareOf(feature: FeatureShare, seeded: number): number {
  return feature === 'seeded' ? seeded : feature;
}

/**
 * A fuel station's canopy, planned — #2975 ({@link FUEL_CANOPY}), and what
 * makes it read as a station from the saddle rather than as a carport:
 *
 * - **The slab**, white: its fascia round the drawn outline and its underside
 *   in `wall`, painted, and its deck in `roof` — the far level's roles, so it
 *   stands at any distance and does not appear from nothing at
 *   `MAPPED_BUILDING_NEAR_METRES`. A band of colour ({@link FUEL_CANOPY}'s
 *   `band`, in `door`) runs round the fascia: a colour and no more, as a sign
 *   band is (`building-paint.ts` §`SIGN_PAINTS`: no text, brand or logo).
 * - **The pump islands** ({@link FUEL_ISLAND}), in a row along its rectangle's
 *   long side, each across it: a white kerb, a column from it to the slab
 *   (`wall`, so the far slab stands on something) and a pump either side of
 *   the column, its body in the band's colour and its head white.
 * - **The forecourt** ({@link FUEL_FORECOURT}), in `driveway`: concrete laid
 *   on the drawn ground under the canopy and `margin` round it, and out to
 *   the carriageway's edge where the road is within `reach`. Its outline is
 *   the plan's `driveway`, so it is cleared of trees and lots as one is.
 *
 * No window, door, shop front or plinth. Inside
 * {@link FOOTPRINT_MAX_TRIANGLES} at any outline: the slab, the columns, the
 * islands and the band are at most 516 triangles at `FOOTPRINT_MAX_VERTICES`
 * (48) sides and {@link FUEL_ISLAND}'s four islands, and the forecourt is
 * laid in what they leave. The underside is drawn with the near level only
 * (in `trim`) where the far level's walls and roof would pass
 * {@link FOOTPRINT_MAX_FAR_TRIANGLES}.
 */
function canopyPlanOf(
  measured: Measured,
  land: LandClassMask,
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  driveways: RingGrid,
): FootprintPlan {
  const { building, centroid, drawn, road, urbanClass, lowest, floor, base, ground } = measured;
  const share = (stream: number): number =>
    footprintShare(measured.draws, centroid.x, centroid.z, stream);
  const beside: BesideTheRoad = { along: 0, lateral: 0, distance: 0 };
  const groundAt = (x: number, z: number): number => {
    nearestInRoadSquare(road, x, z, beside);
    return terrainHeightAt(profile, origin, seed, beside.along, beside.lateral, land);
  };
  const { clearance, thickness, top: bounds, post, band } = FUEL_CANOPY;
  const top =
    building.heightMetres === null
      ? floor + clearance + thickness
      : Math.min(
          floor + bounds.most,
          Math.max(floor + bounds.least, lowest + building.heightMetres),
        );
  const bottom = top - thickness;
  const writing = Object.fromEntries(
    FOOTPRINT_ROLES.map((role) => [role, new TriangleFloats()]),
  ) as Writing;
  const count = (): number =>
    FOOTPRINT_ROLES.reduce((sum, role) => sum + trianglesOf(writing[role]), 0);

  // Its rectangle: `u` along its long side, `v` across it.
  const { cx, cz, ux, uz, halfLong, halfShort } = minimumAreaRectangle(drawn);
  const vx = -uz;
  const vz = ux;
  const at = (a: number, b: number): Pair => [cx + ux * a + vx * b, cz + uz * a + vz * b];

  // The islands' middles, where each is under the slab; one at the middle where none is.
  const islands = Math.max(
    1,
    Math.min(FUEL_ISLAND.most, Math.round((2 * halfLong) / FUEL_ISLAND.spacing)),
  );
  const spots: Pair[] = [];
  for (let island = 0; island < islands; island += 1) {
    const spot = at(((island + 0.5) / islands) * 2 * halfLong - halfLong, 0);
    if (insideRing(drawn, spot[0], spot[1])) spots.push(spot);
  }
  if (spots.length === 0) spots.push([cx, cz]);
  const grounds = spots.map((spot) => groundAt(spot[0], spot[1]));

  // 1. The slab: the fascia, facing out of each edge of the outline, and the deck.
  const outward = signedArea(drawn) > 0 ? 1 : -1;
  const n = drawn.length / 2;
  /** Each edge's fascia from `low` to `high`, `proud` of the outline, into `into`. */
  const fascia = (into: TriangleFloats, low: number, high: number, proud: number): void => {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = drawn[i * 2] as number;
      const az = drawn[i * 2 + 1] as number;
      const bx = drawn[j * 2] as number;
      const bz = drawn[j * 2 + 1] as number;
      const length = Math.hypot(bx - ax, bz - az);
      if (length === 0) continue;
      const nx = ((bz - az) / length) * outward;
      const nz = (-(bx - ax) / length) * outward;
      const u = length / BAY_METRES;
      const v = (high - low) / STOREY_METRES;
      quad(
        into,
        [
          [ax + nx * proud, low, az + nz * proud],
          [bx + nx * proud, low, bz + nz * proud],
          [bx + nx * proud, high, bz + nz * proud],
          [ax + nx * proud, high, az + nz * proud],
        ],
        [nx, 0, nz],
        [
          [0, 0],
          [u, 0],
          [u, v],
          [0, v],
        ],
        PAINTED,
      );
    }
  };
  fascia(writing.wall, bottom, top, 0);
  flatRoof(writing.roof, [drawn], top);
  // 2. A column at each island, from under its kerb to the slab.
  spots.forEach((spot, index) => {
    box(
      writing.wall,
      spot,
      [ux, uz],
      [post / 2, post / 2],
      [(grounds[index] as number) - FUEL_ISLAND.sunk, bottom, floor],
      PAINTED,
      { top: false, bottom: false },
    );
  });
  // The underside: the far level's too, where its walls and roof have the room.
  const underside = new TriangleFloats();
  flatRoof(underside, [drawn], bottom, [0, -1, 0], PAINTED);
  const far =
    trianglesOf(writing.wall) + trianglesOf(writing.roof) + trianglesOf(underside) <=
    FOOTPRINT_MAX_FAR_TRIANGLES;
  const under = far ? writing.wall : writing.trim;
  under.append(underside);

  // 3. The islands: a kerb, and a pump either side of the column.
  const { pump } = FUEL_ISLAND;
  const pumpAt = Math.max(
    post / 2 + pump.length / 2 + pump.clear,
    Math.min(pump.fromColumn, halfShort - FUEL_ISLAND.inset - pump.length / 2),
  );
  const islandHalf = pumpAt + pump.length / 2 + FUEL_ISLAND.end;
  spots.forEach((spot, index) => {
    const ground = grounds[index] as number;
    const kerb = ground + FUEL_FORECOURT.lift + FUEL_ISLAND.kerb;
    box(
      writing.trim,
      spot,
      [vx, vz],
      [islandHalf, FUEL_ISLAND.width / 2],
      [ground - FUEL_ISLAND.sunk, kerb, floor],
      PAINTED,
      { top: true, bottom: false },
    );
    for (const side of [-1, 1]) {
      const centre: Pair = [spot[0] + vx * pumpAt * side, spot[1] + vz * pumpAt * side];
      box(
        writing.door,
        centre,
        [vx, vz],
        [pump.length / 2, pump.width / 2],
        [kerb, kerb + pump.body, floor],
        PAINTED,
        { top: true, bottom: false },
      );
      box(
        writing.trim,
        centre,
        [vx, vz],
        [pump.length / 2 - pump.headInset, pump.width / 2 - pump.headInset],
        [kerb + pump.body, kerb + pump.head, floor],
        PAINTED,
        { top: true, bottom: false },
      );
    }
  });

  // 4. The band of colour round the fascia.
  fascia(writing.door, bottom + band.inset, top - band.inset, band.proud);

  // 5. The forecourt: under the canopy and its margin round it, and out to the road's edge,
  // in the triangles the rest has left.
  const { a0, a1, b0, b1, across, along } = forecourtOf(
    { at, halfLong, halfShort },
    (x, z) => (nearestInRoadSquare(road, x, z, beside) ? beside.distance : undefined),
    FOOTPRINT_MAX_TRIANGLES - count(),
  );
  const metres = (i: number, j: number): Pair => [
    ((a1 - a0) * i) / across,
    ((b1 - b0) * j) / along,
  ];
  const corner = (i: number, j: number): Vec => {
    const [a, b] = metres(i, j);
    const [x, z] = at(a0 + a, b0 + b);
    return [x, groundAt(x, z) + FUEL_FORECOURT.lift, z];
  };
  const paving = plainIn([CLAD_PAVING, 0, a1 - a0, -1]);
  for (let i = 0; i < across; i += 1) {
    for (let j = 0; j < along; j += 1) {
      quad(
        writing.driveway,
        [corner(i, j), corner(i + 1, j), corner(i + 1, j + 1), corner(i, j + 1)],
        [0, 1, 0],
        UNMAPPED,
        paving,
        [metres(i, j), metres(i + 1, j), metres(i + 1, j + 1), metres(i, j + 1)],
      );
    }
  }
  const driveway = Float32Array.of(...at(a0, b0), ...at(a1, b0), ...at(a1, b1), ...at(a0, b1));
  // Placed, so the plans after this one keep their driveways off it.
  driveways.add(driveway);

  const triangles = Object.fromEntries(
    FOOTPRINT_ROLES.map((role) => [role, writing[role].taken()]),
  ) as Record<FootprintRole, Float32Array>;
  const roofSurface = roofSurfaceOf('flat', share(STREAM_ROOF));
  return {
    centroid,
    footprint: Float32Array.from(drawn),
    base,
    ground,
    storeys: 1,
    eaves: top,
    roof: 'flat',
    roofVariant: 'plain',
    pitchDegrees: 0,
    surfaces: { wall: 'render', roof: roofSurface },
    cladding: { wall: 'photograph', roof: 'photograph', course: 0 },
    // A canopy is white whatever stands beside it (`paintTown` leaves it), and its band and
    // its pumps one of the colours a forecourt is dressed in.
    paint: {
      wall: FUEL_CANOPY.paint.wall,
      roof: seededEntry(share(STREAM_PAINT_ROOF), roofPaintsOf(roofSurface, false)?.length ?? 1),
      trim: FUEL_CANOPY.paint.trim,
      door: FUEL_CANOPY.paint.bands[
        seededEntry(share(STREAM_PAINT_DOOR), FUEL_CANOPY.paint.bands.length)
      ] as number,
    },
    garage: false,
    driveway,
    // #2848: a canopy is no shop front, so it has no apron (`takesApron`).
    apron: NO_RING,
    dormers: 0,
    shop: { front: false, awning: false, cornice: false },
    porch: false,
    steeple: false,
    frontStep: undefined,
    urban: urbanClass,
    family: measured.family,
    inferred: false,
    archetype: 'unknown',
    buildingArchetype: 'unknown',
    model: undefined,
    kit: undefined,
    tint: packedInstanceTint(centroid.x, centroid.z, MASONRY_TINT),
    triangles,
    triangleCount: count(),
    farTriangleCount: trianglesOf(writing.wall) + trianglesOf(writing.roof),
  };
}

/** A forecourt's paving, planned: its bounds in its canopy's rectangle's axes, and its pieces. */
interface Forecourt {
  readonly a0: number;
  readonly a1: number;
  readonly b0: number;
  readonly b1: number;
  /** How many pieces it is laid in along `a`, and along `b`. */
  readonly across: number;
  readonly along: number;
}

/**
 * A canopy's forecourt — #2975 ({@link FUEL_FORECOURT}): its rectangle and
 * the margin round it, the side nearest the road moved out to `short` of the
 * carriageway's edge — measured where that side comes nearest it, so a
 * forecourt askew to the road touches it at one corner and never crosses it —
 * where that is within `reach`, and in where the margin would have crossed
 * it. `distance` is how far a point is from the drawn road's middle. Laid in
 * pieces of `piece` metres, or as many times larger as keeps it within
 * `room` triangles and its own `most`.
 */
function forecourtOf(
  canopy: {
    readonly at: (a: number, b: number) => Pair;
    readonly halfLong: number;
    readonly halfShort: number;
  },
  distance: (x: number, z: number) => number | undefined,
  room: number,
): Forecourt {
  const { margin, reach, short, piece, most } = FUEL_FORECOURT;
  const a = canopy.halfLong + margin;
  const b = canopy.halfShort + margin;
  // Each side's two ends, as `a, b` pairs, and the step out of it.
  const sides: readonly { readonly ends: readonly [Pair, Pair]; readonly out: Pair }[] = [
    {
      ends: [
        [a, -b],
        [a, b],
      ],
      out: [1, 0],
    },
    {
      ends: [
        [-a, -b],
        [-a, b],
      ],
      out: [-1, 0],
    },
    {
      ends: [
        [-a, b],
        [a, b],
      ],
      out: [0, 1],
    },
    {
      ends: [
        [-a, -b],
        [a, -b],
      ],
      out: [0, -1],
    },
  ];
  const target = ROAD_WIDTH_METRES / 2 + short;
  /** How far the side `index`, moved `t` out, is from the carriageway's edge at its nearest. */
  const gap = (index: number, t: number): number => {
    const side = sides[index] as (typeof sides)[number];
    let least = Number.POSITIVE_INFINITY;
    const [[a0, b0], [a1, b1]] = side.ends;
    for (const share of [0, 0.5, 1]) {
      const [x, z] = canopy.at(
        a0 + (a1 - a0) * share + side.out[0] * t,
        b0 + (b1 - b0) * share + side.out[1] * t,
      );
      least = Math.min(least, distance(x, z) ?? Number.POSITIVE_INFINITY);
    }
    return least - target;
  };
  // The side that faces the road: the one whose middle is nearest it. (Two sides share the
  // corner nearest the road, and moving the wrong one out brings nothing nearer.)
  let nearest = 0;
  let nearestGap = Number.POSITIVE_INFINITY;
  for (let index = 0; index < sides.length; index += 1) {
    const { ends } = sides[index] as (typeof sides)[number];
    const [x, z] = canopy.at((ends[0][0] + ends[1][0]) / 2, (ends[0][1] + ends[1][1]) / 2);
    const left = distance(x, z) ?? Number.POSITIVE_INFINITY;
    if (left < nearestGap) {
      nearest = index;
      nearestGap = left;
    }
  }
  // Out by what is left to the road, which never passes it: a distance falls no faster than `t`.
  let t = 0;
  if (Number.isFinite(nearestGap)) {
    for (let step = 0; step < 16; step += 1) {
      const left = gap(nearest, t);
      if (Math.abs(left) < 0.01) break;
      t += left;
    }
    if (!(t >= -margin && t <= reach) || gap(nearest, t) < -0.05) t = 0;
  }
  const out = (sides[nearest] as (typeof sides)[number]).out;
  const a0 = -a - (out[0] === -1 ? t : 0);
  const a1 = a + (out[0] === 1 ? t : 0);
  const b0 = -b - (out[1] === -1 ? t : 0);
  const b1 = b + (out[1] === 1 ? t : 0);
  // Two triangles is the least it can be: one piece.
  const limit = Math.max(2, Math.min(room, most));
  let size: number = piece;
  for (;;) {
    const across = Math.max(1, Math.ceil((a1 - a0) / size));
    const along = Math.max(1, Math.ceil((b1 - b0) / size));
    if (2 * across * along <= limit) return { a0, a1, b0, b1, across, along };
    size *= 1.5;
  }
}

/** One measured footprint's plan — the second half of {@link measureFootprint}. */
function planFootprint(
  measured: Measured,
  land: LandClassMask,
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  maxVertices: number,
  others: {
    readonly grid: RingGrid;
    readonly own: number;
    readonly porches: RingGrid;
    readonly driveways: RingGrid;
  },
  party: readonly PartyWall[],
  roofing: RoofSplitting,
  choice: ArchetypeChoice = NO_ARCHETYPE,
): FootprintPlan {
  // #2975: a fuel station's canopy is no building: no walls, roof, door or window.
  if (measured.canopy) {
    return canopyPlanOf(measured, land, profile, origin, seed, others.driveways);
  }
  const { building, centroid, drawn, road, urbanClass, lowest, area, part, use } = measured;
  const { base, ground, floor, family, inferred, steep } = measured;
  // #1791: a mapped garage or shed stands on a home's land and is no home — no window, no
  // house feature; a civic block is no house and no shop.
  const outbuilding = family === 'garage' || family === 'shed';
  // #2024: a pole building has no window, and a plain door, as an outbuilding.
  const pole = family === 'pole-building';
  const civic = use === 'civic';
  // #1791: a civic block's and a shed's door is plain, so wears no wreath; a garage's is its garage door.
  const doorKind: 'door' | 'plain' | 'none' =
    civic || family === 'shed' || pole ? 'plain' : family === 'garage' ? 'none' : 'door';
  const share = (stream: number): number =>
    footprintShare(measured.draws, centroid.x, centroid.z, stream);
  const beside: BesideTheRoad = { along: 0, lateral: 0, distance: 0 };
  const groundAt = (x: number, z: number): number => {
    nearestInRoadSquare(road, x, z, beside);
    return terrainHeightAt(profile, origin, seed, beside.along, beside.lateral, land);
  };
  const rectangle = minimumAreaRectangle(drawn);
  const rectangularity = rectangle.area > 0 ? Math.abs(signedArea(drawn)) / rectangle.area : 0;
  // #3251: the style its setting calls for — modern beside a village, town or city-centre
  // stretch, traditional on farmland and beside a rural or unclassed one — which chooses its
  // house model, its contemporary archetype and the modern flats; none with the lever off.
  const houseStyle =
    choice.houseStyles === true
      ? houseStyleOf({
          urban: urbanClass,
          farmland: land.classAt(centroid.x, centroid.z) === 'farmland',
          share: share(STREAM_HOUSE_STYLE),
        })
      : undefined;
  // #1635: a terraced footprint — one with a party wall — is flat, whatever the gable rule says.
  // #3132: a terrace's party wall; a flush wall shared outside one changes no roof.
  const terraced = party.some((wall) => wall.terrace);
  // #1660: an L, T, U or Z as 2 or 3 rectangles, each pitched; a rectangle as its snapped self.
  const split = roofing.split && !roofing.flat ? rectanglesOf(drawn) : undefined;
  const front = part ? undefined : doorEdgeOf(drawn, road, party);
  const frontFrame = front === undefined ? undefined : edgeFrameOf(drawn, front.edge);
  // #2021: a mapped place of worship's steeple, at the end of its long axis away from its
  // front door (the owner's ruling of 2026-11-03), and seeded where the door is within `tell`
  // of the axis's middle, or there is none.
  const steepleAt = ((): SteepleSite | undefined => {
    if (choice.steeples !== true || part || family !== 'civic') return undefined;
    if (!isWorship(building.buildingType, building.landmark)) return undefined;
    const doorAlong =
      frontFrame === undefined
        ? 0
        : (frontFrame.mx - rectangle.cx) * rectangle.ux +
          (frontFrame.mz - rectangle.cz) * rectangle.uz;
    const end =
      Math.abs(doorAlong) >= STEEPLE.tell
        ? doorAlong > 0
          ? -1
          : 1
        : share(STREAM_STEEPLE) < 0.5
          ? 1
          : -1;
    return steepleSiteOf(drawn, rectangle, end);
  })();
  // #1790: the mapped `roof:shape`, where the lever is on and the footprint is not terraced. A
  // pitched one only on a shape a pitched roof is built on — a rectangle, or #1660's L, T, U
  // or Z; on any other the tag is not read, and the roof is as before.
  const tag =
    roofing.mapped === true && !terraced && building.roofShape !== null
      ? MAPPED_ROOFS[building.roofShape]
      : undefined;
  const mappedRoof =
    tag !== undefined &&
    (tag.roof === 'flat' ||
      split !== undefined ||
      rectangularity >= FOOTPRINT_GABLE_MIN_RECTANGULARITY)
      ? tag
      : undefined;
  // #1794: a mapped place of worship drawn as a church — a nave under a steep gable and
  // #2021's tower and spire — where its footprint holds a nave and the tower stands on it
  // (`mapped-landmarks.ts`); a flat mapped roof is no nave's. A split roof that fell back to
  // the flat one is no church either, and keeps its block.
  const church =
    choice.churches === true &&
    !roofing.flat &&
    !terraced &&
    steepleAt !== undefined &&
    (mappedRoof === undefined || mappedRoof.roof !== 'flat') &&
    churchFits({ area, rectangularity, rectilinear: split !== undefined });
  // #1794: and where its mapped height is its spire's, its nave's walls are its mapped storeys'
  // or `CHURCH.storeys`, and the spire's top is that height.
  const naveStoreys =
    (roofing.mapped === true ? levelsOf(building.levels) : null) ?? CHURCH.storeys;
  const spired = church && spireIsMapped(building.heightMetres, naveStoreys * STOREY_METRES);
  const storeys = spired ? naveStoreys : measured.storeys;
  const wallHeight = spired ? naveStoreys * STOREY_METRES : measured.wallHeight;
  const eaves = spired ? floor + wallHeight : measured.eaves;
  const storey = spired ? STOREY_METRES : measured.storey;
  const mappedSpire = spired ? lowest + (building.heightMetres ?? 0) : undefined;
  // #1795: a mapped town hall or school drawn as one, where its footprint holds the block.
  const civicLandmark =
    choice.civicLandmarks === true &&
    family === 'civic' &&
    !part &&
    !terraced &&
    civicLandmarkFits({ area, rectangularity })
      ? civicLandmarkOf(building.buildingType, building.landmark)
      : undefined;
  // #1783: the commercial or multi-family building it is, which sets its cladding, roof,
  // ground floor and upper windows together; `unknown` is planned as before.
  // #1791: an untyped or commercial footprint by its cue, an apartment block as a garden
  // apartment wherever that fits, and every other mapped type none.
  const archetypeOfBuilding =
    family === undefined || family === 'commercial'
      ? buildingArchetypeOf
      : family === 'apartments'
        ? apartmentArchetypeOf
        : undefined;
  const buildingCues: BuildingArchetypeInput = {
    area,
    aspect: rectangle.halfShort > 0 ? rectangle.halfLong / rectangle.halfShort : 0,
    rectangularity,
    fourCorners: drawn.length / 2 === 4,
    storeys,
    use,
    urban: urbanClass,
    terraced,
  };
  // #3251: a modern block of flats first, where the setting calls for the modern style.
  const buildingArchetype: PlanBuildingArchetype =
    choice.buildings === true && !part && archetypeOfBuilding !== undefined
      ? houseStyle === 'modern' && modernFlatsFit(buildingCues)
        ? 'modern-flats'
        : archetypeOfBuilding(buildingCues)
      : 'unknown';
  // The roof by the plan's own rule, before #3251's contemporary house may flatten it.
  const pitchedByRule =
    !roofing.flat &&
    // #1794: a church's nave is pitched, at any size or height.
    (church ||
      (mappedRoof !== undefined
        ? mappedRoof.roof !== 'flat'
        : pitchedFootprint({
            // #2024: a pole building's low gable, at any size.
            area: pole ? Math.min(area, FOOTPRINT_GABLE_MAX_AREA) : area,
            rectangularity,
            wallHeight,
            use,
            terraced,
            rectilinear: split !== undefined,
          }) ||
          // #1783: a garden apartment's low roof, over its whole band, where its walls are low enough.
          (buildingArchetype === 'garden-apartment' &&
            wallHeight <= FOOTPRINT_GABLE_MAX_EAVES_METRES)));
  const residential = use === 'residential' && !outbuilding;
  const shape = footprintShapeOf(drawn.length / 2, split?.length);
  // #3251: a contemporary house, first, where the setting calls for the modern style: an
  // untyped footprint or a mapped house that no building archetype took, while #1782's
  // archetypes are on. A mapped bungalow, a church and every other mapped type keep theirs: a
  // church is a mapped civic type, so the family test is the one that keeps it out. A part has
  // no front and is no house; and the modern flats, chosen above, are not a house either.
  const contemporary =
    choice.on &&
    houseStyle === 'modern' &&
    frontFrame !== undefined &&
    (family === undefined || family === 'house') &&
    buildingArchetype === 'unknown'
      ? contemporaryArchetypeOf(
          {
            area,
            rectangularity,
            shape,
            storeys,
            residential,
            terraced,
            pitched: pitchedByRule,
            roofMapped: mappedRoof !== undefined,
            share: share(STREAM_CONTEMPORARY_ROOF),
          },
          choice.startYear === true ? building.startYear : null,
        )
      : undefined;
  // #3251: flat under a contemporary flat roof and over the modern flats, but for a mapped
  // roof, which is the building's own.
  const pitched =
    pitchedByRule &&
    !(
      mappedRoof === undefined &&
      (contemporary === 'contemporary-flat' || buildingArchetype === 'modern-flats')
    );
  // #3251: plain windows, no shingle and its own walls: a contemporary house's and the flats'.
  const modernLook = contemporary !== undefined || buildingArchetype === 'modern-flats';
  // #3132: and a flush wall shared outside a terrace, drawn once as a party wall is.
  const shared: {
    readonly party?: { readonly walls: readonly PartyWall[]; readonly eaves: number };
  } = party.length > 0 ? { party: { walls: party, eaves } } : {};
  // #1782: the US house it is, from what the plan already has, which sets its features
  // together; `unknown` keeps every independent share, as before. #1791: a mapped house
  // by the same rule, a mapped bungalow the bungalow alone, and every other mapped type none.
  const archetype: PlanHouseArchetype =
    contemporary ??
    (choice.on &&
    frontFrame !== undefined &&
    (family === undefined || family === 'house' || family === 'bungalow')
      ? houseArchetypeOf(
          {
            area,
            aspect: rectangle.halfShort > 0 ? rectangle.halfLong / rectangle.halfShort : 0,
            rectangularity,
            shape,
            storeys,
            residential,
            urban: urbanClass,
            terraced,
            // Deeper than wide: the front wall is across the long axis, not along it.
            deep:
              Math.abs(frontFrame.ex * rectangle.ux + frontFrame.ez * rectangle.uz) < Math.SQRT1_2,
            pitched,
          },
          family === 'bungalow' ? BUNGALOW_ONLY : undefined,
          // #1793: its mapped year, which only narrows the candidates.
          choice.startYear === true ? building.startYear : null,
        )
      : 'unknown');
  const features = droppedFeatures(
    // #1794: a church's nave under its steep gable.
    church
      ? CHURCH_FEATURES
      : archetype !== 'unknown'
        ? (archetypeFeaturesOf(archetype) ?? SEEDED_FEATURES)
        : // #3251: the modern flats' own.
          buildingArchetype === 'modern-flats'
          ? MODERN_FLATS_FEATURES
          : // #1783: a garden apartment's, as a house's are; #1791: and every mapped apartment
            // block's, so none has a garage.
            buildingArchetype === 'garden-apartment' || family === 'apartments'
            ? GARDEN_APARTMENT_FEATURES
            : family === undefined
              ? SEEDED_FEATURES
              : // #2024: an inferred barn's gambrel on a seeded share only.
                measured.inferred && family === 'barn'
                ? INFERRED_BARN_FEATURES
                : (TYPED_FEATURES[family] ?? SEEDED_FEATURES),
    choice.dropped,
  );
  const pitches = features.pitches === 'seeded' ? ROOF_PITCHES_DEGREES : features.pitches;
  const chimneyShare = shareOf(features.chimney, CHIMNEY_SHARE);
  const pictureShare = shareOf(features.picture, PICTURE_SHARE);
  // #1785: a pitched roof in its archetype's variant, on the footprint's own share, or in
  // the one asked for; every variant has a gable end, so is a `gable`.
  const wanted = roofing.variants ?? 'off';
  // #1790: a mapped roof's own shape, whatever the archetype's; over a cap, its plain roof.
  const variant: PlanRoofVariant =
    !pitched || roofing.plain === true
      ? 'plain'
      : mappedRoof !== undefined
        ? mappedRoof.variant
        : wanted === 'off'
          ? 'plain'
          : wanted !== 'archetype'
            ? wanted
            : features.roofVariant !== 'none' &&
                share(STREAM_ROOF_VARIANT) < features.roofVariant[1]
              ? features.roofVariant[0]
              : 'plain';
  // #1581: a pitched roof is a gable or, seeded, a hip; a barn is always a gable. #1791: a
  // civic block's is its low hip. Since #1790 a mapped roof is the one it names, over the
  // mapped type's own (#1791): the `roof:shape` is the building's, the type's roof a default.
  const roof: FootprintRoof = !pitched
    ? 'flat'
    : mappedRoof !== undefined
      ? mappedRoof.roof
      : variant === 'plain' &&
          (use === 'residential' || civic) &&
          share(STREAM_HIP) < shareOf(features.hip, HIP_SHARE)
        ? 'hip'
        : 'gable';
  const pitchDegrees =
    roof === 'flat'
      ? 0
      : variant === 'skillion'
        ? SKILLION_PITCH_DEGREES
        : (pitches[Math.floor(share(STREAM_PITCH) * pitches.length)] as number);
  // The rectangles a pitched roof is built over, the largest first. A split of one is a
  // rectangle or a near-rectangle, which plans as before on the minimum-area rectangle;
  // two or three is the notch fix. #1790: a mapped gable's on a rectangle, its ridge turned
  // as its tags say.
  const roofRectangles: readonly Rectangle[] =
    split === undefined || split.length === 1
      ? [
          mappedRoof !== undefined && roof === 'gable' && TURNABLE.has(variant)
            ? roofTurnedOf(rectangle, building)
            : rectangle,
        ]
      : split;
  // Gutters, the downpipe, the dormers and the chimney: on the largest only.
  const main = roofRectangles[0] as Rectangle;
  // #1790: a mapped skillion's low eave on a rectangle, toward its `roof:direction`; else the front.
  const facingDown =
    mappedRoof !== undefined ? downSlopeOf(building.roofDirectionDegrees) : undefined;
  // #1790: a mapped attic storey admits dormers below their least pitch.
  const attic = roofing.mapped === true && (building.roofLevels ?? 0) >= 1;
  // #1784: the archetype's eaves across a slope, while the lever is on; else #1581's.
  const overhang =
    choice.porches === true && features.eaves !== 'seeded' ? features.eaves : EAVES_OVERHANG_METRES;
  // #1790: none on a skillion, whose ridge is its high eave.
  const withChimney =
    roof !== 'flat' &&
    variant !== 'skillion' &&
    residential &&
    share(STREAM_CHIMNEY) < chimneyShare;
  // Which end of the ridge the chimney stands toward; a side-hipped roof hips the other (#1785).
  const chimneyEnd = share(STREAM_CHIMNEY) < chimneyShare / 2 ? 1 : -1;
  // A canopy only where it stands clear of the road's clearance, as the walls do.
  // #1795: and a town hall's entry under one on posts, its surround.
  const withPorch =
    front !== undefined &&
    front.length >= PORCH.width &&
    front.distance - PORCH.depth >= ROAD_CLEARANCE_METRES &&
    ((residential && share(STREAM_PORCH) < shareOf(features.canopy, PORCH_SHARE)) ||
      civicLandmark === 'townhall');
  const withPosts =
    civicLandmark === 'townhall' ||
    share(STREAM_POSTS) < shareOf(features.canopyPosts, PORCH_POSTS_SHARE);

  // #1792: the mapped `building:material` and, on a pitched roof, `roof:material`, while
  // the lever is on — over the archetype's cladding and every seeded share.
  const wallMaterial = choice.mappedPaint === true ? building.wallMaterial : null;
  // A material nothing draws (`concrete`) is unread, as on the wall side: it leaves the seeded draw.
  const roofMaterial =
    choice.mappedPaint === true &&
    roof !== 'flat' &&
    building.roofMaterial !== null &&
    (building.roofMaterial === 'asphalt' ||
      MAPPED_ROOF_SURFACES[building.roofMaterial] !== undefined)
      ? building.roofMaterial
      : null;
  // #1792: `wood` is clapboard wherever clapboard is drawn, but on a barn, whose planks are wood.
  const woodSiding =
    wallMaterial === 'wood' && !part && storeys <= TOWER_STOREYS && family !== 'barn';
  // #1588: the US house — its cladding, its windows' style, a garage.
  const clapboard =
    woodSiding ||
    ((wallMaterial === null || MAPPED_WALL_SURFACES[wallMaterial] === undefined) &&
      residential &&
      !part &&
      storeys <= TOWER_STOREYS &&
      share(STREAM_SIDING) < shareOf(features.siding, SIDING_SHARE));
  // #2024: a pole building's roof is its grey sheet, never shingles. #1792: a mapped
  // `asphalt` roof is shingles, and any other mapped one none.
  const shingled =
    roofMaterial !== null
      ? roofMaterial === 'asphalt'
      : // #3251: nor a contemporary house's low roof, which is its plain grey.
        roof !== 'flat' && !pole && !modernLook && share(STREAM_SHINGLE) < SHINGLE_SHARE;
  const { least, most } = CLAPBOARD_COURSE_METRES;
  const course = clapboard ? least + (most - least) * share(STREAM_COURSE) : 0;
  const wallClad = clapboard ? cladOf(CLAD_CLAPBOARD, course) : CLAD_PHOTOGRAPH;
  const brickFoundation =
    clapboard &&
    share(STREAM_FOUNDATION) < shareOf(features.brickFoundation, BRICK_FOUNDATION_SHARE);
  const flags =
    // #1783: a main-street block's upper windows are sashes, in the bays' rhythm.
    // #3251: but a contemporary house's and the modern flats' are plain panes.
    ((residential && !modernLook) || buildingArchetype === 'main-street' ? STYLE_SASH : 0) +
    (residential && share(STREAM_SHUTTERS) < shareOf(features.shutters, SHUTTER_SHARE)
      ? STYLE_SHUTTERS
      : 0) +
    (roof === 'flat' ? STYLE_FLAT_ROOF : STYLE_EAVES) +
    (brickFoundation ? STYLE_BRICK_FOUNDATION : 0) +
    (use === 'commercial' ? STYLE_COMMERCIAL : 0) +
    // #1636: a tower in a covered urban class is glazed; with no class, as before. #1792: and
    // a tower mapped `glass` in any.
    ((urbanClass !== 'unknown' || wallMaterial === 'glass') && storeys >= GLAZED_MIN_STOREYS
      ? STYLE_GLAZED
      : 0) +
    // #1663: a terraced building's corners are its row's, and carry no quoin.
    (terraced ? STYLE_TERRACED : 0);
  const wallStyle: Style = [wallClad, flags, 0, -1];
  const roofStyle: Style = shingled
    ? [cladOf(CLAD_SHINGLE, SHINGLE_COURSE_METRES), 0, 0, -1]
    : NO_STYLE;
  // #1590: a shop's front on a commercial building's front wall, where it is
  // long enough; since #1636 on every building's in a city centre, its wall
  // facing the route, whatever the floors above are — but since #1791 never on a mapped
  // civic block's, a garage's or a shed's.
  const shop =
    front !== undefined &&
    frontFrame !== undefined &&
    (use === 'commercial' || (urbanClass === 'city-centre' && doorKind === 'door')) &&
    front.length >= SHOP_FRONT_MIN_WALL_METRES
      ? shopOf(
          front.length,
          eaves - floor,
          (corners) => {
            const ring = Float32Array.from(
              corners.flatMap(([a, n]) => [
                frontFrame.mx + frontFrame.ex * a + frontFrame.nx * n,
                frontFrame.mz + frontFrame.ez * a + frontFrame.nz * n,
              ]),
            );
            const middle = centroidOf(ring);
            const near = roadSegmentsNear(
              profile,
              origin,
              middle.x,
              middle.z,
              radiusAbout(ring, middle.x, middle.z) + ROAD_CLEARANCE_METRES,
              awningSegments,
            );
            return (
              (awningSegments.length === 0 ||
                ringToRoad(ring, near, awningSegments) >= ROAD_CLEARANCE_METRES) &&
              !others.grid.meets(ring, others.own) &&
              // #1601: nor through the building's own wing, past a reflex corner.
              !ringsMeet(ring, drawn)
            );
          },
          {
            sign: share(STREAM_SIGN),
            awning: share(STREAM_AWNING),
            paint: share(STREAM_AWNING_PAINT),
            stripes: share(STREAM_AWNING_STRIPES),
            depth: share(STREAM_AWNING_DEPTH),
            // #1783: an awning on two in three main-street shop fronts; a strip front's sign band.
            ...(buildingArchetype === 'main-street'
              ? { awningShare: MAIN_STREET_AWNING_SHARE }
              : {}),
            ...(buildingArchetype === 'strip-front' ? { signed: true } : {}),
            // #2975: a café's front always has its awning, where one fits.
            ...(measured.poi === 'cafe' ? { awningShare: 1 } : {}),
          },
        )
      : undefined;
  const frontBays = front === undefined ? 0 : baysOf(front.length);
  // #1791: a mapped garage's bays, at least one. Its door is the middle bay, which sits at the
  // front's middle (along nought) whether the count is odd or even, so the count is not rounded.
  const garageBays = Math.max(1, frontBays);
  const garage =
    front !== undefined &&
    frontFrame !== undefined &&
    residential &&
    shop === undefined &&
    frontBays >= GARAGE_MIN_BAYS &&
    share(STREAM_GARAGE) < shareOf(features.garage, GARAGE_SHARE)
      ? garageOf(
          {
            length: front.length,
            bays: frontBays,
            bay: share(STREAM_GARAGE_END) < 0.5 ? 0 : frontBays - 1,
          },
          frontFrame,
          road,
          { ring: drawn, others },
          groundAt,
        )
      : // #1791: a mapped garage's own door, in the middle of its bays, and its driveway where
        // one fits.
        family === 'garage' && front !== undefined && frontFrame !== undefined
        ? garageOf(
            { length: front.length, bays: garageBays, bay: (garageBays - 1) / 2 },
            frontFrame,
            road,
            { ring: drawn, others },
            groundAt,
          )
        : undefined;
  // #1791: and where no driveway fits, the door alone.
  const garageDoorAlone =
    garage === undefined && family === 'garage' && front !== undefined && frontFrame !== undefined
      ? {
          width: front.length / garageBays,
          ground: groundAt(frontFrame.mx, frontFrame.mz),
        }
      : undefined;
  // #1589: whether a porch's ring is clear of the road. The front edge's
  // middle is exactly `front.distance` from the nearest stretch of it, so a
  // ring within that less the clearance of it is, and only one nearer asks
  // the road, as rule 3 asks it of a footprint.
  const clearOfRoad = (ring: Ring): boolean => {
    if (front !== undefined && frontFrame !== undefined) {
      const reach = radiusAbout(ring, frontFrame.mx, frontFrame.mz);
      if (front.distance - reach >= ROAD_CLEARANCE_METRES) return true;
    }
    const middle = centroidOf(ring);
    const near = roadSegmentsNear(
      profile,
      origin,
      middle.x,
      middle.z,
      radiusAbout(ring, middle.x, middle.z) + ROAD_CLEARANCE_METRES,
      porchSegments,
    );
    return (
      porchSegments.length === 0 || ringToRoad(ring, near, porchSegments) >= ROAD_CLEARANCE_METRES
    );
  };
  // #1589: a front porch's or its ring's `(a, n)` corners in the front's frame, in the world.
  const onFront = (corners: readonly (readonly [number, number])[]): Ring =>
    frontFrame === undefined
      ? NO_RING
      : Float32Array.from(
          corners.flatMap(([a, n]) => [
            frontFrame.mx + frontFrame.ex * a + frontFrame.nx * n,
            frontFrame.mz + frontFrame.ez * a + frontFrame.nz * n,
          ]),
        );
  // #1589: a front porch round the door, where it fits; it replaces the canopy.
  const frontPorchSpec =
    front !== undefined &&
    frontFrame !== undefined &&
    residential &&
    shop === undefined &&
    share(STREAM_FRONT_PORCH) < shareOf(features.frontPorch, FRONT_PORCH.share)
      ? frontPorchOf(
          {
            length: front.length,
            ...(garage === undefined
              ? {}
              : { garage: { along: garage.along, width: garage.width } }),
            floor,
            wallTop: porchWallTopOf(
              floor,
              eaves,
              roof,
              eavePitchOf(variant, pitchDegrees),
              overhang,
            ),
            // #1784: the archetype's full-width porch on posts.
            full: choice.porches === true && features.porchWidth === 'full',
            lowest,
            groundAt: (a, n) =>
              groundAt(
                frontFrame.mx + frontFrame.ex * a + frontFrame.nx * n,
                frontFrame.mz + frontFrame.ez * a + frontFrame.nz * n,
              ),
            clear: (corners) => {
              const ring = onFront(corners);
              return (
                clearOfRoad(ring) &&
                !others.grid.meets(ring, others.own) &&
                !ringsMeet(ring, drawn) &&
                // #1601: and off every porch and driveway placed before it.
                !others.porches.meets(ring, -1) &&
                !others.driveways.meets(ring, -1)
              );
            },
          },
          {
            width: share(STREAM_PORCH_WIDTH),
            depth: share(STREAM_PORCH_DEPTH),
            posts: share(STREAM_PORCH_POSTS),
            side: share(STREAM_PORCH_SIDE),
            roof: share(STREAM_PORCH_ROOF),
          },
        )
      : undefined;
  const middle = (frontBays - 1) / 2;
  // #3251: and on a contemporary house of two storeys too.
  const picture =
    (storeys === 1 || contemporary !== undefined) &&
    residential &&
    shop === undefined &&
    frontBays >= 3 &&
    frontBays % 2 === 1 &&
    share(STREAM_PICTURE) < pictureShare
      ? garage === undefined
        ? middle + (share(STREAM_PICTURE) < pictureShare / 2 ? -1 : 1)
        : middle + (garage.bay === 0 ? 1 : -1)
      : -1;
  const windows: Windows = {
    // #1790: in storeys of the mapped levels', where it has them.
    top: (eaves - floor) / storey,
    ...(storey === STOREY_METRES ? {} : { storey }),
    doorEdge: front?.edge ?? -1,
    clad: wallClad,
    flags,
    picture,
    ...(roof === 'gable' ? { gableAxis: [main.ux, main.uz] as const } : {}),
    ...(roof === 'gable' && roofRectangles.length > 1 ? { gableRectangles: roofRectangles } : {}),
    ...(variant === 'side-hipped'
      ? { hipped: { rectangles: roofRectangles, end: -chimneyEnd } }
      : {}),
    // #1791: a mapped garage or shed has no window.
    ...(outbuilding || pole ? { blind: true } : {}),
    // #1795: a town hall's and a school's front an odd number of bays, its door the middle one.
    ...(civicLandmark !== undefined ? { oddFront: true } : {}),
    ...(!part && steep ? { below: Math.floor((floor - lowest) / storey) } : {}),
  };
  // The slope the gutters' downpipe and the dormers are on: the one facing the front.
  // Since #1785 each rectangle's, for a saltbox's front.
  const facingOf = (each: Rectangle): number =>
    frontFrame === undefined ? 1 : frontFrame.nx * -each.uz + frontFrame.nz * each.ux >= 0 ? 1 : -1;
  const facing = facingOf(main);
  // The downpipe's end: away from the garage, where it is on that slope's wall.
  const garageEnd =
    garage === undefined
      ? share(STREAM_GARAGE_END) < 0.5
        ? 1
        : -1
      : (garage.plan.x - main.cx) * main.ux + (garage.plan.z - main.cz) * main.uz >= 0
        ? 1
        : -1;
  // #1786: the archetype's called-for dormers, each kind on its own least pitch; else #1588's.
  const call: DormerCall = choice.dormers === true ? features.dormers : 'none';
  const dormerKind: DormerKind = call === 'none' ? 'gabled' : call[0];
  const withDormers =
    roof !== 'flat' &&
    residential &&
    // #1790: or lower, under a mapped attic storey; the dormer is still built only where it fits.
    (attic || pitchDegrees >= DORMER_KIND_MIN_PITCH_DEGREES[dormerKind]) &&
    (call !== 'none' || share(STREAM_DORMER) < shareOf(features.dormer, DORMER_SHARE)) &&
    // #1785: a half-hipped or side-hipped roof's slopes are the gable's, and carry them; a
    // gambrel's and a saltbox's are not, and do not; nor, since #1790, a skillion's.
    variant !== 'gambrel' &&
    variant !== 'saltbox' &&
    variant !== 'skillion';

  const holes = building.rings
    .slice(1)
    .filter((hole) => hole.length >= 6)
    .map((hole) => simplifyRing(hole, FOOTPRINT_SIMPLIFY_METRES, maxVertices));
  /** What one build drew of #1588's extras, #1590's cornice and #2021's steeple. */
  interface Extras {
    garage: boolean;
    dormers: number;
    cornice: boolean;
    steeple: boolean;
    /** #1795: a town hall's cupola. */
    cupola: boolean;
  }
  // #2206: the owner's ruling: a tagged roof material is the nave's only, and a spire stays
  // slate. The roof role is one surface, so a spire on a plan whose roof tag is read is a
  // role of its own ({@link SPIRE_SURFACE}), plain; every other plan keeps it in `roof`.
  const spireApart = roofMaterial !== null;
  const spireInto = (writing: Writing): TriangleFloats =>
    spireApart ? writing.spire : writing.roof;
  const spireStyle: Style = spireApart ? NO_STYLE : roofStyle;
  const build = (
    withHoles: boolean,
    withCornice: boolean,
    withSteeple: boolean,
  ): { writing: Writing; drew: Extras } => {
    const rings = withHoles ? [drawn, ...holes] : [drawn];
    const writing: Writing = {
      wall: new TriangleFloats(),
      plinth: new TriangleFloats(),
      roof: new TriangleFloats(),
      parapet: new TriangleFloats(),
      door: new TriangleFloats(),
      chimney: new TriangleFloats(),
      trim: new TriangleFloats(),
      dormer: new TriangleFloats(),
      'dormer-roof': new TriangleFloats(),
      driveway: new TriangleFloats(),
      shopfront: new TriangleFloats(),
      porch: new TriangleFloats(),
      'porch-roof': new TriangleFloats(),
      'porch-trim': new TriangleFloats(),
      spire: new TriangleFloats(),
      // #2848: laid by `layAprons`, once every plan's porch and driveway is placed.
      apron: new TriangleFloats(),
    };
    const drew: Extras = {
      garage: false,
      dormers: 0,
      cornice: false,
      steeple: false,
      cupola: false,
    };
    // #1795: where a town hall's cupola stands — the highest ridge's middle, or a flat roof's
    // middle where that is on the roof — and its axis.
    // Its drum's four corners must all stand on the footprint, so a long thin one gets none.
    const drumOn = (site: SteepleSite): boolean =>
      [1, -1].every((a) =>
        [1, -1].every((b) =>
          insideRing(
            drawn,
            site.cx + (a * site.ux - b * site.uz) * site.half,
            site.cz + (a * site.uz + b * site.ux) * site.half,
          ),
        ),
      );
    const flatCupola: SteepleSite = {
      cx: centroid.x,
      cz: centroid.z,
      ux: rectangle.ux,
      uz: rectangle.uz,
      half: CUPOLA.half,
    };
    let cupolaAt: SteepleSite | undefined =
      civicLandmark === 'townhall' && drumOn(flatCupola) ? flatCupola : undefined;
    // #2021: the top of the roof, which a steeple's tower stands above.
    let roofTop = eaves + PARAPET_METRES;
    // #1590: a commercial roof's parapet under a cornice; since #1635 a terraced roof's too.
    const corniced = withCornice && roof === 'flat' && (use === 'commercial' || terraced) && !part;
    // #1679: and the walls under it say so, as the parapet's face does.
    const walled: Windows = corniced
      ? { ...windows, flags: windows.flags + STYLE_CORNICE }
      : windows;
    // #4870: but a tower's on a slope, whose own walls run down into the ground.
    if (!part && !steep) {
      ringWalls(
        writing.plinth,
        rings,
        [base, floor, floor],
        clapboard ? { metres: [cladOf(brickFoundation ? CLAD_BRICK : CLAD_BLOCK), 0, 0, -1] } : {},
      );
    }
    ringWalls(writing.wall, rings, [!part && steep ? base : floor, eaves, floor], {
      windows: walled,
      ...shared,
    });
    if (roof === 'flat') {
      flatRoof(writing.roof, rings, eaves);
      ringWalls(writing.parapet, rings, [eaves, eaves + PARAPET_METRES, floor], {
        inside: true,
        ...shared,
        ...(corniced
          ? { cornice: (eaves + PARAPET_METRES - CORNICE.depth - floor) / STOREY_METRES }
          : {}),
      });
      if (corniced) {
        cornice(writing.trim, drawn, eaves + PARAPET_METRES, shared.party);
        drew.cornice = true;
      }
    } else {
      // #1785: the plain gable or hip, or the variant, over one rectangle.
      const roofOver = (each: Rectangle, dress: RoofDress): Ridge =>
        variant === 'plain'
          ? pitchedRoof(writing, each, [eaves, floor], roof, pitchDegrees, dress)
          : variantRoof(
              writing,
              each,
              [eaves, floor],
              variant,
              pitchDegrees,
              {
                // #1790: a mapped skillion's low eave on the side its `roof:direction` faces.
                front:
                  variant === 'skillion' && facingDown !== undefined
                    ? facingDown[0] * -each.uz + facingDown[1] * each.ux >= 0
                      ? 1
                      : -1
                    : facingOf(each),
                end: -chimneyEnd,
              },
              dress,
            );
      const ridge = roofOver(main, {
        roof: roofStyle,
        gable: wallStyle,
        overhang,
        ...(residential
          ? { gutters: { side: facing, end: -garageEnd, ground: base + FOUNDATION_METRES } }
          : {}),
      });
      // #1660: every other rectangle at the same pitch and eaves, and wearing the same shape.
      // The chimney stands on the highest ridge — the widest rectangle's — so it clears them all.
      let stack = { rectangle: main, ridge };
      for (const other of roofRectangles.slice(1)) {
        const its = roofOver(other, { roof: roofStyle, gable: wallStyle, overhang });
        if (its.top > stack.ridge.top) stack = { rectangle: other, ridge: its };
      }
      roofTop = stack.ridge.top;
      // An off-centre ridge (a skillion's, a saltbox's) has no middle for the drum to stand on.
      if (civicLandmark === 'townhall') {
        const { cx, cz, ux, uz } = stack.rectangle;
        const site = { cx, cz, ux, uz, half: CUPOLA.half };
        cupolaAt = stack.ridge.offset === undefined && drumOn(site) ? site : undefined;
      }
      if (withChimney) {
        chimney(writing.chimney, stack.rectangle, stack.ridge, [eaves, floor], chimneyEnd);
      }
      if (withDormers && dormerKind !== 'gabled') {
        // #1786: on the route-facing slope — a long side's, or a hip's end where the front is
        // across the ridge — clear of the chimney.
        const { ux, uz, cx, cz, halfShort } = main;
        const ends =
          roof === 'hip' &&
          frontFrame !== undefined &&
          Math.abs(frontFrame.nx * ux + frontFrame.nz * uz) >
            Math.abs(-frontFrame.nx * uz + frontFrame.nz * ux);
        const end =
          frontFrame !== undefined && frontFrame.nx * ux + frontFrame.nz * uz >= 0 ? 1 : -1;
        const frame: SlopeFrame = ends
          ? {
              ox: cx + ux * end * ridge.half,
              oz: cz + uz * end * ridge.half,
              ax: -uz,
              az: ux,
              cx: ux * end,
              cz: uz * end,
              run: halfShort,
            }
          : { ox: cx, oz: cz, ax: ux, az: uz, cx: -uz * facing, cz: ux * facing, run: halfShort };
        drew.dormers = dormerOf(
          writing,
          frame,
          [eaves, floor],
          ridge.top,
          pitchDegrees,
          { kind: dormerKind, reach: Math.min(ridge.half, main.halfLong) },
          { wall: wallStyle, roof: roofStyle },
        );
      } else if (withDormers) {
        // Clear of the chimney: one in the middle, or two either side of it.
        const reach = Math.min(ridge.half, main.halfLong);
        const byReach =
          reach >= DORMER_TWO_REACH_METRES ? 2 : reach >= DORMER_ONE_REACH_METRES ? 1 : 0;
        // #1786: an archetype's count, where the reach admits that many.
        const count = call === 'none' ? byReach : Math.min(call[1], byReach);
        if (count > 0) {
          drew.dormers = dormers(
            writing,
            main,
            [eaves, floor],
            ridge,
            pitchDegrees,
            { side: facing, count, reach },
            { wall: wallStyle, roof: roofStyle },
          );
        }
      }
    }
    if (withSteeple && steepleAt !== undefined) {
      const towerTop = roofTop + STEEPLE.above;
      steeple(
        writing,
        spireInto(writing),
        steepleAt,
        [base, towerTop, floor],
        { wall: wallStyle, roof: spireStyle },
        // #1794: a church's spire, to its top by `CHURCH`'s height rule.
        church
          ? spireApexOf({ ground: lowest, ridge: roofTop, towerTop, mapped: mappedSpire }) -
              towerTop
          : undefined,
      );
      drew.steeple = true;
    }
    // #1795: a town hall's cupola, #2021's tower and spire at a small scale, on the roof's top.
    if (withSteeple && cupolaAt !== undefined) {
      steeple(
        writing,
        spireInto(writing),
        cupolaAt,
        [roofTop - CUPOLA.half, roofTop + CUPOLA.drum, floor],
        { wall: wallStyle, roof: spireStyle },
        CUPOLA.cap,
      );
      drew.cupola = true;
    }
    if (frontFrame !== undefined) {
      // #1791: a mapped garage's door is its garage door, and a civic block's and a shed's plain.
      if (doorKind !== 'none') {
        door(
          writing.door,
          frontFrame,
          floor,
          shop === undefined ? NO_STYLE : [CLAD_PHOTOGRAPH, STYLE_COMMERCIAL, 0, -1],
          doorKind === 'plain',
        );
      }
      if (shop !== undefined) shopFront(writing.shopfront, frontFrame, floor, shop);
      // #1589: a porch, written when it is first read, replaces the canopy.
      if (frontPorchSpec === undefined && withPorch && shop === undefined) {
        porch(writing.trim, frontFrame, floor, withPosts);
      }
      if (garage !== undefined) {
        garageDoor(writing.door, frontFrame, garage.along, garage.width, [garage.ground, floor]);
        drivewayPaving(writing.driveway, garage.plan, groundAt);
        drew.garage = true;
      } else if (garageDoorAlone !== undefined) {
        garageDoor(writing.door, frontFrame, 0, garageDoorAlone.width, [
          garageDoorAlone.ground,
          floor,
        ]);
        drew.garage = true;
      }
    }
    return { writing, drew };
  };
  // #1808: a house's front step, before the door just drawn or at its porch steps' foot.
  const stepOnFront = (
    kind: FrontStep['kind'],
    a: number,
    n: number,
    y: number,
  ): FrontStep | undefined =>
    frontFrame === undefined
      ? undefined
      : {
          kind,
          x: frontFrame.mx + frontFrame.ex * a + frontFrame.nx * n,
          y,
          z: frontFrame.mz + frontFrame.ez * a + frontFrame.nz * n,
          yaw: Math.atan2(frontFrame.nx, frontFrame.nz),
        };
  const frontStep =
    !residential || shop !== undefined
      ? undefined
      : frontPorchSpec === undefined
        ? stepOnFront('doorstep', 0, DOORSTEP_OUT_METRES, floor)
        : stepOnFront(
            'porch-step',
            frontPorchSpec.stepsAt,
            frontPorchSpec.depth + frontPorchSpec.steps * FRONT_PORCH.step.tread,
            frontPorchSpec.ground,
          );
  const porchCount = frontPorchSpec === undefined ? 0 : porchTriangleCount(frontPorchSpec);
  const fits = (writing: Writing): boolean =>
    FOOTPRINT_ROLES.reduce((sum, role) => sum + trianglesOf(writing[role]), 0) + porchCount <=
      FOOTPRINT_MAX_TRIANGLES &&
    trianglesOf(writing.wall) + trianglesOf(writing.roof) <= FOOTPRINT_MAX_FAR_TRIANGLES;
  // Holes while they fit. #1588's and #1589's detail needs no such rule: a
  // flat plan of 48 walls with a garage, the longest driveway and a porch is
  // about 600 (`front-porches.test.ts` §"the most a plan can be").
  // #1590: a cornice round a footprint of many walls may not fit; the plan
  // does without it before it does without its holes, and only a plan that
  // drew one is built again for it.
  const holed = holes.length > 0;
  let built = build(holed, true, true);
  if (!fits(built.writing) && built.drew.cornice) built = build(holed, false, true);
  // #2021: a steeple that will not fit is left off before the holes are, and put back once
  // they are: a civic block has no garage, porch or dormer (a town hall's canopy is trim, not a porch), so without its holes there is room.
  if (!fits(built.writing) && (built.drew.steeple || built.drew.cupola)) {
    built = build(holed, false, false);
  }
  if (holed && !fits(built.writing)) built = build(false, false, true);
  // #1785: a roof variant that will not fit falls back to the plain roof, then as before.
  if (variant !== 'plain' && !fits(built.writing)) {
    return planFootprint(
      measured,
      land,
      profile,
      origin,
      seed,
      maxVertices,
      others,
      party,
      // #1790: and a mapped one too, to its plain gable or hip.
      { ...roofing, variants: 'off', plain: true },
      choice,
    );
  }
  // #1782: an archetype's plan that will not fit gives up its dormers, then its porch.
  if (archetype !== 'unknown' && choice.dropped < ARCHETYPE_DROPS.length && !fits(built.writing)) {
    return planFootprint(
      measured,
      land,
      profile,
      origin,
      seed,
      maxVertices,
      others,
      party,
      roofing,
      { ...choice, dropped: choice.dropped + 1 },
    );
  }
  // #1660: a split roof that will not fit falls back to the flat one — never truncated.
  if (roofRectangles.length > 1 && roof !== 'flat' && !fits(built.writing)) {
    return planFootprint(
      measured,
      land,
      profile,
      origin,
      seed,
      maxVertices,
      others,
      party,
      { ...roofing, flat: true },
      // The flat retry is `unknown`, so it is planned as with the lever off: nothing dropped.
      { ...choice, dropped: 0 },
    );
  }
  const { writing, drew } = built;

  const triangles = Object.fromEntries(
    FOOTPRINT_ROLES.map((role) => [role, writing[role].taken()]),
  ) as Record<FootprintRole, Float32Array>;
  if (frontPorchSpec !== undefined && frontFrame !== undefined) {
    porchOnRead(triangles, () => {
      const porchWriting = {
        porch: new TriangleFloats(),
        'porch-roof': new TriangleFloats(),
        'porch-trim': new TriangleFloats(),
      };
      frontPorch(porchWriting, frontFrame, frontPorchSpec, roofStyle);
      return porchWriting;
    });
  }
  // #1585: a house model, where one fits the footprint (`house-models.ts`) — and since
  // #1635 never on a terraced one, which a detached model would stand apart from its row;
  // since #1791 nor on a mapped garage or shed, which no house model is.
  // #3251: and only a model of the style its setting calls for — modern beside a village,
  // town or city-centre stretch, traditional on farmland and beside a rural or unclassed one.
  const houseModels = choice.houseModels ?? HOUSE_MODELS;
  const fitting =
    part || terraced || frontFrame === undefined || outbuilding
      ? []
      : houseModelsFitting(
          {
            long: 2 * rectangle.halfLong,
            short: 2 * rectangle.halfShort,
            rectangularity,
            storeys,
            use,
            front: frontOf(rectangle, frontFrame.nx, frontFrame.nz),
            style: houseStyle,
          },
          houseModels,
        );
  // The model chosen, of the set it was fitted from, placed as the committed model of its id.
  const chosen = houseModels[fitting[seededEntry(share(STREAM_HOUSE_MODEL), fitting.length)] ?? -1];
  const model =
    chosen === undefined
      ? undefined
      : placeHouseModel(
          houseModelIndexOf(chosen.id),
          rectangle,
          frontFrame?.nx ?? 0,
          frontFrame?.nz ?? 0,
          base,
        );
  // #3334: wrapped in the downtown kit's facade pieces, where its setting and its kind call
  // for it (`facade-kit.ts` §`kitKindOf`): a commercial footprint, or a terrace's house,
  // beside a town's or a city centre's street. Only a whole building with a front and a flat
  // roof, which is what the wrap draws, so its far level — this extrusion — is the same shape.
  // #3350: and with no courtyard: the wrap roofs its outer ring alone, so a holed footprint's
  // roof would close over the courtyard its extrusion keeps open, at the near level's reach.
  // Never where a house model fits (the owner's ruling on #3273: the brick shop stays), nor a
  // mapped type that is not a shop's or a house's, nor a landmark.
  // Nor a tower on a slope (#4870), whose storeys below its ground floor the wrap would leave blank.
  const kitKind =
    choice.facadeKit === true &&
    model === undefined &&
    !steep &&
    front !== undefined &&
    roof === 'flat' &&
    !holed &&
    !part &&
    !outbuilding &&
    !pole &&
    !church &&
    civicLandmark === undefined &&
    (family === undefined || family === 'commercial' || family === 'terrace' || family === 'house')
      ? kitKindOf({
          urban: urbanClass,
          farmland: land.classAt(centroid.x, centroid.z) === 'farmland',
          use,
          storeys,
          terraced,
        })
      : undefined;
  const wallMaterialSurface =
    wallMaterial === null ? undefined : MAPPED_WALL_SURFACES[wallMaterial];
  const roofMaterialSurface =
    roofMaterial === null ? undefined : MAPPED_ROOF_SURFACES[roofMaterial];
  const wallSurface = clapboard
    ? SIDING_SURFACE
    : // #1792: the mapped material's surface, over every rule below.
      wallMaterialSurface !== undefined
      ? wallMaterialSurface
      : // #1795: a town hall's and a school's brick.
        civicLandmark !== undefined
        ? 'brick'
        : // #3251: a contemporary house's and the modern flats' render — and under clapboard
          // its boards, which are drawn on render too. Never a surface of their own: a seventh
          // surface in a frame is a building that waits for a refill (`mapped-buildings.ts`).
          modernLook
          ? 'render'
          : // #1783: a main-street block's brick, and a garden apartment's where it is not clapboard.
            buildingArchetype === 'main-street' || buildingArchetype === 'garden-apartment'
            ? 'brick'
            : // #1791: a mapped barn's planks, under any roof.
              family === 'barn'
              ? 'planks'
              : // #2024: a pole building's metal sheet.
                pole
                ? 'corrugated'
                : wallSurfaceOf(use, storeys, roof, share(STREAM_WALL));
  // #3352: the mapped wall colour, where it is the plan's wall paint: as `pinnedPaintOf` reads it.
  const mappedWallColour =
    choice.mappedPaint === true &&
    building.wallColour !== null &&
    mappedPaintOf(building.wallColour, wallSurface, false) !== undefined
      ? MAPPED_PALETTE[building.wallColour]
      : undefined;
  const kit =
    kitKind === undefined || front === undefined
      ? undefined
      : wrapFootprint({
          kind: kitKind,
          ring: drawn,
          base,
          floor,
          eaves,
          storeys,
          // What it is walled in and painted is its extrusion's, so the two levels are one building.
          surface: wallSurface,
          // #3352: and a mapped wall colour, which `paintTown` keeps (`pinnedPaintOf`), is the
          // wrap's too: the nearest of its skin's own shades, which the extrusion's entry is not.
          ...(mappedWallColour === undefined ? {} : { colour: mappedWallColour }),
          seed: Math.floor(share(STREAM_FACADE_KIT) * 0x1_0000_0000),
          awning: shop !== undefined && shop.awning > 0,
          parapet: PARAPET_METRES,
          frontEdge: front.edge,
          shared: sharedStretches(party),
          budget: REALISTIC_KIT_WRAP_TRIANGLES,
        });
  // #2024: a pole building's roof grey `slate`, the nearest the belt has to a metal one.
  // #2100: and a church's with a steeple, flat or not, so its spire is slate and never
  // the flat roof's gravel: the roof role is one surface, and its top is behind the parapet.
  // #1792: a mapped roof material's surface over each of those, on a pitched roof.
  const roofSurface = shingled
    ? SHINGLE_SURFACE
    : roofMaterialSurface !== undefined
      ? roofMaterialSurface
      : // #3251: and a contemporary house's low roof.
        (pole && roof !== 'flat') || drew.steeple || (contemporary !== undefined && roof !== 'flat')
        ? 'slate'
        : roofSurfaceOf(roof, share(STREAM_ROOF));
  const triangleCount =
    FOOTPRINT_ROLES.reduce((sum, role) => sum + trianglesOf(writing[role]), 0) + porchCount;
  const driveway = drew.garage && garage !== undefined ? drivewayRing(garage.plan) : NO_RING;
  // #1601: placed, so the plans after this one keep off them.
  if (frontPorchSpec !== undefined) others.porches.add(onFront(porchRingOf(frontPorchSpec)));
  if (driveway.length > 0) others.driveways.add(driveway);
  return {
    centroid,
    footprint: Float32Array.from(drawn),
    base,
    ground,
    storeys,
    eaves,
    roof,
    roofVariant: variant,
    pitchDegrees,
    surfaces: { wall: wallSurface, roof: roofSurface },
    cladding: {
      wall: clapboard ? 'clapboard' : 'photograph',
      roof: shingled ? 'shingle' : 'photograph',
      course,
    },
    // Where the paint starts; `paintTown` moves it off a neighbour's. #1792: a mapped colour's
    // nearest paint is where it stays.
    paint: {
      wall:
        (choice.mappedPaint === true
          ? mappedPaintOf(building.wallColour, wallSurface, false)
          : undefined) ?? seededEntry(share(STREAM_PAINT_WALL), paintsOf(wallSurface)?.length ?? 1),
      roof:
        (choice.mappedPaint === true
          ? mappedPaintOf(building.roofColour, roofSurface, shingled)
          : undefined) ??
        seededEntry(share(STREAM_PAINT_ROOF), roofPaintsOf(roofSurface, shingled)?.length ?? 1),
      trim: seededEntry(share(STREAM_PAINT_TRIM), TRIM_PAINTS.length),
      door: seededEntry(share(STREAM_PAINT_DOOR), DOOR_PAINTS.length),
    },
    garage: drew.garage,
    driveway,
    apron: NO_RING,
    dormers: drew.dormers,
    shop: {
      front: shop !== undefined,
      awning: shop !== undefined && shop.awning > 0,
      cornice: drew.cornice,
    },
    porch: frontPorchSpec !== undefined,
    steeple: drew.steeple,
    frontStep,
    urban: urbanClass,
    family,
    inferred,
    archetype,
    buildingArchetype,
    model,
    kit,
    tint: packedInstanceTint(centroid.x, centroid.z, MASONRY_TINT),
    triangles,
    triangleCount,
    // #2761: and the plinth, which the far level draws so a house on a slope stands on the ground.
    farTriangleCount:
      trianglesOf(writing.wall) +
      trianglesOf(writing.plinth) +
      trianglesOf(writing.roof) +
      trianglesOf(writing.spire),
  };
}
