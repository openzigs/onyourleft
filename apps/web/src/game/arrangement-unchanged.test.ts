// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The same route still produces the same world — #341's own criterion.
 *
 * ## Why this file exists, and why it is not part of `scatter.test.ts`
 *
 * #341 replaces five generated solids with models from the CC0 pack
 * [ADR 0022](../../../../docs/adr/0022-game-scenery-model-pack.md) names. Its most
 * important requirement is a **negative** one, and both the issue and D-4 state
 * it in the same words: *"If a route produces a different arrangement of
 * scenery after this lands, that is a defect, and a test should say so."*
 *
 * `scatter.ts` decides **where** scenery goes — the seeded hash of position,
 * the verge, the budget and its distance-biased thinning, the tree line — and
 * none of it is touched by that change. But "none of it is touched" is a claim
 * about a diff, and a diff is exactly what a reviewer of a 300-line renderer
 * change stops reading carefully. So the claim is pinned to a number instead.
 *
 * ## What the number is, and what makes it evidence
 *
 * A digest of every field of every item of thirty-two frames of a bending,
 * climbing, 3 km route — kind, position, rotation and scale, at a fixed
 * precision — taken through the **real** `sceneFrame`, which is the path the
 * renderer is actually handed. ⚠️ **It was computed on `main`, before a line of
 * #341 was written**, and committed unchanged. A golden generated *after* a
 * change describes the change rather than guarding against it, which is this
 * repository's §5 trap in its purest form.
 *
 * ⚠️ **#348 moved it, deliberately, and #351 moved it back — every number here
 * was re-taken after each** — so for those two issues and for those two alone
 * they are a record rather than a guard. The assertion below says so where
 * somebody reading a red run will be, and says what discharges them instead.
 *
 * ⚠️ **#367 did NOT move it, and that is what makes this file evidence again.**
 * That issue gives every item a `variant`, and its own fourth criterion asks
 * for this digest to be *"confronted deliberately: variants change what stands
 * somewhere, not where"*. Nothing here was re-taken for it — the number is the
 * one #355 left behind — because a variant is drawn from a hash stream of its
 * own and reads a part of the slot hash none of the other seven quantities
 * reads. `serialise` deliberately does **not** carry the variant, so the digest
 * stays a statement about the arrangement; that the variants exist at all is
 * asserted separately below, because a field that was always zero would leave
 * this equally unmoved.
 *
 * ⚠️ **A digest alone can be satisfied by an empty world**, so the counts and
 * three fully written-out items sit beside it: a frame that stopped placing
 * anything, a kind that stopped appearing, or a thinning that started returning
 * the same item twice all fail on those before the digest is reached.
 *
 * ## What it deliberately does not say
 *
 * Nothing about what an item **looks like**. That is the half #341 changes, and
 * `three-renderer.test.ts` and `game.browser.spec.ts` are where it is asserted.
 * This file would be equally green with every kind drawn as a cube.
 */

import { describe, expect, it } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  routeProfile,
  type RoutePoint,
} from '@onyourleft/domain';

import type { Billboard } from './billboards';
import { windingRoute } from './route-fixtures-testing';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin } from './terrain';
import { SCATTER_KINDS, SCATTER_VARIANT_SLOTS, STRUCTURE_KINDS, type ScatterItem } from './scatter';

const LATITUDE_DEGREES = 51.5;
const BILLBOARD_SWEEP_METRES = 12_000;
const BILLBOARD_SWEEP_STEP_METRES = 150;
const METRES_PER_DEGREE_LATITUDE = 111_320;

/**
 * A 3 km route that bends one way the whole time — to the left, west of north
 * — runs level, then climbs and descends.
 *
 * Deliberately not straight and not level: `scatter.ts` reads the route's own
 * latitude and altitude for the tree line, and a flat straight fixture would
 * leave both of those unexercised while looking like a thorough one.
 *
 * ⚠️ **The first 500 m are level, and #348 is why** — a reviewer who remembers
 * a route that climbed from the start line is reading the old file. Every
 * metre of the old fixture was on a 4 % gradient, so nothing on it ever met
 * `kindWeights`' settlement test and the only buildings it produced were the
 * handful of cells either side of the summit where the gradient passes through
 * zero. #348 roughly halved how much scenery a stretch carries, and those few
 * cells stopped producing one at all — which turned *"still uses every kind"*
 * below into a test that could not be satisfied. A level valley floor is the
 * place a building belongs, and putting one in the fixture is a better repair
 * than weakening the assertion to five kinds.
 */
function bendingRoute(): RoutePoint[] {
  const points: RoutePoint[] = [];
  const radius = 400;
  for (let along = 0; along <= 3000; along += 10) {
    const turned = along / radius;
    const north = radius * Math.sin(turned);
    // ⚠️ WEST since #583, and the digests below did not move. Until #583 the
    // world was drawn as a mirror of its map, so the route that bent EAST was
    // drawn — and placed — exactly as this one, bending west, is now. #583
    // mirrored the projection and nothing that places; the mirrored fixture
    // reproducing every digest and anchor to the millimetre is the evidence.
    // Left bending east, the sweep is a different one (6 954 natural items
    // rather than 6 952, a different first house), which is the mirror
    // showing, not the arrangement moving.
    // ⚠️ What that does NOT mean on a real route: the digest held because the
    // FIXTURE was mirrored, not because a rider's route draws as it did. On
    // the owner's routes scenery keeps its screen side while every bend now
    // turns the other way, so the inside-of-bend limits (`scatter.ts`
    // §`bandsAt`) land on the other side and a route does not look identical
    // to main — the 6 952 → 6 954 difference above is exactly that.
    const east = -radius * (1 - Math.cos(turned));
    points.push({
      position: geographicPosition(
        degreesLatitude(LATITUDE_DEGREES + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(
          -0.12 +
            east / (METRES_PER_DEGREE_LATITUDE * Math.cos((LATITUDE_DEGREES * Math.PI) / 180)),
        ),
      ),
      elevation: altitudeMetres(
        along <= 500 ? 0 : along <= 1750 ? (along - 500) * 0.04 : (3000 - along) * 0.04,
      ),
    });
  }
  return points;
}

/**
 * One item as a string, at a precision a floating-point round trip cannot move.
 *
 * Millimetres for a position, a thousandth of a radian for a rotation. Both are
 * far finer than anything a rider could see and far coarser than the last bit
 * of a double, so the digest pins the arrangement without pinning the exact
 * bit pattern of an intermediate — which would go red on a different CPU.
 */
function serialise(item: ScatterItem): string {
  return [
    item.kind,
    item.x.toFixed(3),
    item.y.toFixed(3),
    item.z.toFixed(3),
    item.rotation.toFixed(3),
    item.scale.toFixed(3),
  ].join(' ');
}

/**
 * One item IN PLAN — everything {@link serialise} records but its height — #458.
 *
 * ⚠️ **Split out because #458 moves the heights and nothing else.** Scenery
 * stood at the ROAD's height beside it until then, and it stands on the
 * terrain since; a digest over `y` cannot tell "the trees moved" from "the
 * ground under them did". This one can, and it was taken on `main` before a
 * line of #458 was written, which is what makes it evidence about #458.
 */
function serialisePlan(item: ScatterItem): string {
  return [
    item.kind,
    item.x.toFixed(3),
    item.z.toFixed(3),
    item.rotation.toFixed(3),
    item.scale.toFixed(3),
    String(item.variant),
  ].join(' ');
}

/**
 * {@link serialise}, with a plant's, a rock's or a post's height left out and
 * everything built's kept — #4907, which moves those heights and nothing else.
 */
function serialiseBuilt(item: ScatterItem): string {
  const grows = (SCATTER_KINDS as readonly string[]).includes(item.kind);
  return serialise(grows ? { ...item, y: 0 } : item);
}

/**
 * One billboard as a string — #976, at {@link serialise}'s precision: where
 * it stands in plan, which way it faces, the side of the road and the
 * odometer it was sited at. Not its height, for {@link serialisePlan}'s
 * reason: the ground under it is the terrain's, not the billboards'.
 */
function serialiseBillboard(board: Billboard): string {
  return [
    board.x.toFixed(3),
    board.z.toFixed(3),
    board.rotation.toFixed(3),
    String(board.side),
    board.along.toFixed(3),
  ].join(' ');
}

/** FNV-1a, 32-bit, as eight hex digits. Short enough to read in a diff. */
function digest(lines: readonly string[]): string {
  let hash = 0x811c9dc5;
  for (const line of lines) {
    for (let at = 0; at < line.length; at += 1) {
      hash ^= line.charCodeAt(at);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    hash ^= 0x0a;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * Every item of every frame of a sweep along the fixture, in frame order.
 * `wooded` is #1534's control: the settlements' ground left as it was;
 * `scatterItems` #4833's: a budget that takes nothing away.
 */
function sweep(wooded = false, scatterItems?: number): readonly ScatterItem[] {
  const profile = routeProfile(bendingRoute());
  const origin = corridorOrigin(profile);
  const start = atStartLine(profile);
  const items: ScatterItem[] = [];
  for (let at = 0; at < 1500; at += 47) {
    const frame = sceneFrame({
      profile,
      origin,
      state: { ...start, ride: { ...start.ride, distance: metres(at) } },
      settlementsWooded: wooded,
      ...(scatterItems === undefined ? {} : { scatterItems }),
    });
    items.push(...frame.scatter);
  }
  return items;
}

/**
 * Every billboard of every frame of a sweep along a 12 km winding road, a
 * frame every 150 m — #976, through the real `sceneFrame`, so what the
 * renderer is handed after `clearOfBillboards` and the nearest-first cut.
 * A road of its own: the fixture above carries one billboard in its 3 km,
 * measured, too few for a digest to say much.
 */
function billboardSweep(): readonly Billboard[] {
  const profile = windingRoute(BILLBOARD_SWEEP_METRES);
  const origin = corridorOrigin(profile);
  const start = atStartLine(profile);
  const boards: Billboard[] = [];
  for (let at = 0; at < BILLBOARD_SWEEP_METRES; at += BILLBOARD_SWEEP_STEP_METRES) {
    const frame = sceneFrame({
      profile,
      origin,
      state: { ...start, ride: { ...start.ride, distance: metres(at) } },
    });
    boards.push(...frame.billboards);
  }
  return boards;
}

describe('the arrangement a route produces — #341', () => {
  const placed = sweep();

  it('places the same scenery it placed before the models landed', () => {
    // ⚠️ **Regenerated for #348, #351, #353 and now #355, and a scenery-tuning
    // issue is the one kind of change this number is allowed to move for.** The
    // original was computed on `main` before a line of #341 was written, which
    // is what made it evidence about #341; this one was computed *after* #355's
    // own change, so it is **not** evidence about #355. It cannot be: #355
    // exists to move the arrangement, and a golden cannot both permit a change
    // and guard against it.
    //
    // What discharges #355 instead is `scatter.test.ts`, which asserts the
    // properties that must survive the move — determinism, call-order
    // independence, the seam, the carriageway, the separation, how much of the
    // world stands in the near field, and since #353 how far from the
    // centreline it stands — together with `three-renderer.test.ts` §"the verge
    // stands inside the near cone — #355", which is the one property this
    // chain of four issues never had: that the scenery is where the camera can
    // see it. None of them names a coordinate. **This digest goes back to being
    // what it was written for the moment the next change arrives**: the next
    // model swap, renderer change or refactor that says it leaves placement
    // alone is measured against it, and D-4's *"a different arrangement is a
    // defect"* applies to that one exactly as it applied to #341.
    //
    // ⚠️ **Regenerated for #458, and ONLY the heights moved** — `e80be45a`
    // before it. The scenery stands on the landform since #458 rather than at
    // the road's height beside it, so every `y` in this digest changed and no
    // `x`, `z`, rotation, scale or variant did: the plan digest below was taken
    // on `main` before #458 and is unmoved by it, which is the evidence this
    // one cannot give about its own change.
    //
    // ⚠️ **And regenerated for #460, which moves the arrangement on purpose** —
    // `058b273e` before it. A scattered building is gone, a village and its
    // fields stand in front of the scenery, and the scenery in the village's
    // gardens is cleared. `settlements.test.ts` asserts what must be true of
    // the new arrangement — grouped, facing the road, the same every lap —
    // and none of it names a coordinate.
    //
    // ⚠️ **And regenerated for #571, which moves the arrangement on purpose** —
    // `e0ca4264` before it. Everything beside the road now stands beside the
    // DRAWN road (`terrain.ts` §`drawnRoadFrame`) rather than the route, and
    // takes the road's direction at its own distance rather than at the
    // nearest grid point. On this fixture's 400 m arc the ribbon runs 4 cm
    // inside the route, and the direction was up to half a grid step stale:
    // measured against the sweep before #571, the median item moved 0.13 m
    // and the furthest 0.44 m, every kind, rotation, scale and variant the
    // same. `corner-placement.test.ts` is what asserts the property that
    // needed the move — nothing in the carriageway at a planner's sharp
    // corner — and none of it names a coordinate here.
    //
    // ⚠️ **And regenerated for #1534, which clears the village's ground on
    // purpose** — `a68475ff` before it. The trees, shrubs and rocks standing on
    // a settlement's plots, its front gardens and the ground behind its
    // buildings are taken out (`settlements.ts` §`clearOfSettlements`), and
    // NOTHING else moved: the sweep with that rule off still gives `a68475ff`
    // to the digit — "#1534's control" below — which is the evidence that the
    // scenery outside the settlements is the scenery it was.
    //
    // ⚠️ **And regenerated for #1565, which moves the arrangement on purpose**
    // — `bf49aa71` before it. A village's middle plot, either side, is its
    // crossroads (`settlements.ts` §`everyVillagePlot`, `cross-streets.ts`
    // §`villageJunction`): the house that stood on it is gone, and the row of
    // shops stands one plot further on. The natural scenery did not move — 6 661
    // items in 968 places, below, exactly as #1534 left them — and the
    // structures are 16 fewer over the sweep: the middle plot's houses, seen
    // in every frame that holds them.
    //
    // ⚠️ **And regenerated for #1566, which moves the arrangement on purpose**
    // — `6f8fe1a7` before it. A village is laid out by plot: the plots either
    // side of its crossroads, both sides, are always built and commercial (a
    // row of shops, or a main-street block, which is a row of shops in this
    // digest), one plot nearer the road than a house, and a plot that may hold
    // a house model clears its whole length of trees. The natural scenery did
    // not move on this fixture — 6 661 items in 968 places, below — and the
    // structures are as many: what moved is which kind stands on four plots a
    // village, and where. `settlements-variety.test.ts` asserts the layout and
    // names no coordinate.
    //
    // ⚠️ **And regenerated for #2101, and ONLY the heights moved** —
    // `31116546` before it. Every item stands at the height of the drawn
    // ground's highest triangle under it (`landform.ts` §`standingOnGround`)
    // rather than at `terrainHeightAt`'s, which can differ from the triangles
    // by millimetres on this fixture's gentle arc and by metres beside a very
    // sharp bend. The plan digest below is unmoved by it, and so are the
    // counts: nothing here stands over no ground, so nothing was dropped.
    //
    // ⚠️ **And regenerated for #2761, and again ONLY the heights moved** —
    // `c227601d` before it. A building drawn as its kind is lowered until its
    // foundation meets the lowest drawn ground under its whole outline, not
    // only under its middle (`landform.ts` §`standingOnGround`): on this
    // fixture's slopes the villages' churches stood 0.2 m and some houses up
    // to 0.58 m above the ground at their downhill ends. Each is lowered by
    // that, none by more than its foundation, so none is dropped: the plan
    // digest and the counts are unmoved.
    //
    // ⚠️ **#3319 moved it, deliberately, and it was `6f3f03dd` until then** —
    // the owner's ruling of 2026-12-01 that a village's pavement is planted
    // too: 66 street trees in the sweep (`street-trees.ts`), and the natural
    // scenery ceding them their share of the scatter budget, which binds on
    // this fixture (29 natural items fewer). The structures did not move, nor
    // did the first and last items.
    // ⚠️ **#3319's review moved it, and it was `5adf5ca4` until then**: a
    // street tree is spaced by the road's odometer, as the lamp posts are,
    // not by its walk's own length, which this fixture's 400 m arc makes about
    // 1 % longer or shorter, so a village's trees each side moved along by
    // under a metre (0.15 m to 0.8 m measured on such an arc). The counts
    // below did not move.
    //
    // ⚠️ **And regenerated for #4740, and ONLY the heights of walls, hedges
    // and fences moved** — `79a65f46` before it. Each is one level 8 m piece,
    // and stood at the ground under its middle its downhill end hung in the
    // air on this fixture's slopes; it is lowered until its foot meets the
    // lower of the ground under its two ends (`landform.ts`
    // §`standingOnGround`, `boundary-ends.test.ts`). None is dropped and
    // none moves in plan: the plan digest and the counts are unmoved.
    //
    // ⚠️ **And again for #4774, and again ONLY those heights moved** —
    // `59d02aaf` before it. A wall, hedge or fence stands at the middle of
    // the line between the ground under its two ends and is drawn sheared
    // along it (`landform.ts` §`runAlong`), not lowered onto its lower end.
    // With those three kinds' heights left out of the digest it is
    // `ad8bdf18` before and after, measured on both.
    //
    // ⚠️ **And for #4775, and ONLY the heights of houses and rows of shops
    // moved** — `50454537` before it. A plot's house model has a level floor
    // on a footing (`landform.ts` §`footedOn`, `house-footing.test.ts`) and
    // no longer stands on the ground under its point with a corner over air;
    // a plot whose ground falls too far under its model is its kind, lowered
    // as #2761 lowers one. With those two kinds' heights written as `h` in
    // the digest it is `3b41d2bb` before and after, measured on both.
    //
    // ⚠️ **And for #4789, and ONLY heights moved** — `f67b3bff` before it. The
    // corridor's row where its dense points meet the coarse ones is turned to
    // lie between its neighbours on a bend (`terrain.ts` §`ribbonNormals`), so
    // the drawn ground's triangles beside it, about 150 m ahead, are others:
    // 234 of the sweep's 8 599 items stand up to 16 mm higher or lower, three
    // by more than 10 mm. The plan digest and the counts are unmoved.
    //
    // ⚠️ **And for #4833, which changes what the scatter budget leaves out and
    // moves nothing** — `fe251645` before it. An item is drawn where the budget
    // has room for it there and at every place still to come
    // (`scatter.ts` §`SteadyBudget`), so that none comes and goes, and a frame
    // of this fixture, whose budget binds nearly all along it, carries a
    // twelfth less. "takes none of it away", below, is the evidence that
    // nothing stands anywhere else: with no budget to spend, the sweep is the
    // one `main` had before it, to the digit.
    //
    // ⚠️ **And for #4907, and ONLY plants', rocks' and posts' heights moved** —
    // `29b31a6c` before it. Each has one height for the ride
    // (`settled-ground.ts`) where it had each frame's ground's: 2 966 of the
    // sweep's 6 114 are others by over half a millimetre, 347 by over 10 mm,
    // the most by 83 mm. With those kinds' heights left out it is `c483d426`
    // before and after, measured on both, and it is held next.
    //
    // ⚠️ **And for #4810, and ONLY the heights of house models moved** —
    // `0d542c68` and `c483d426` before it. A model's floor has one height a
    // pass too, where it had each frame's. With the models' heights left out
    // the two are `a9fb74d7` and `54997501` before and after, measured on both.
    expect(digest(placed.map(serialise))).toBe('0fb385b5');
    expect(digest(placed.map(serialiseBuilt))).toBe('9e36386b');
  });

  it('places the same scenery with a budget that takes none of it away — #4833', () => {
    // Taken on `main` at a219a215c, before a line of #4833 was written.
    const every = sweep(false, 1_000_000);
    expect(every).toHaveLength(10_245);
    // ⚠️ `381ea420` until #4907, for the reason above: heights alone.
    // ⚠️ And `729b67df` and `0e7d6e2a` until #4810, for the reason above.
    expect(digest(every.map(serialise))).toBe('c763e870');
    expect(digest(every.map(serialiseBuilt))).toBe('0794ca83');
    expect(digest(every.map(serialisePlan))).toBe('c4b65dc1');
  });

  it('places the same scenery IN PLAN as it did before the terrain — #458', () => {
    // Taken on `main` at 45178a0, before a line of #458 was written. #458
    // moved every height (the digest above) and did not move this.
    //
    // ⚠️ **#460 moved it, deliberately, and it was `3a7a24e4` until then** —
    // the same change the digest above records, seen in plan. Like that one it
    // is now a record rather than evidence, until the next change that says it
    // leaves placement alone.
    //
    // ⚠️ **#571 moved it too, and it was `d6e24a9e` until then** — the same
    // move as the digest above, in plan.
    //
    // ⚠️ **#1534 moved it, and it was `2830159f` until then** — the village's
    // ground cleared, as above, and only that.
    //
    // ⚠️ **#1565 moved it, and it was `66dea453` until then** — the village's
    // crossroads, as above, and only that.
    //
    // ⚠️ **#1566 moved it, and it was `6b432fa3` until then** — the village's
    // commercial centre, as above, and the variant this one carries: a
    // village house's shape is its plot's rule now, unlike its neighbours',
    // and a village's rows of shops share one.
    //
    // ⚠️ **#3319 moved it, and it was `417f2463` until then** — the village's
    // street trees, as above, and only that.
    // ⚠️ **#3319's review moved it, and it was `3a0335ee` until then**: a
    // street tree is spaced by the road's odometer, as the lamp posts are,
    // not by its walk's own length, which this fixture's 400 m arc makes about
    // 1 % longer or shorter, so a village's trees each side moved along by
    // under a metre (0.15 m to 0.8 m measured on such an arc). The counts
    // below did not move.
    //
    // ⚠️ **#4833 moved it, and it was `c973d774` until then**: what the budget
    // leaves out, as above, and only that.
    expect(digest(placed.map(serialisePlan))).toBe('4cd38946');
  });

  it('places exactly what it did before #1534 with the settlements’ ground left wooded — #1534’s control', () => {
    // Every number #571 left behind, unmoved: so what #1534 changed is the
    // scenery on a settlement's ground and nothing else. `settlements.test.ts`
    // §"#1534" asserts the same item by item — what went stood on that ground,
    // and everything that stayed stands where it stood.
    //
    // ⚠️ **#1565 moved this control too, and it was `a68475ff` / `2830159f`,
    // 6 952 natural items in 1 019 places and 1 917 structures until then**:
    // the house on a village's middle plot is its crossroads now, so with the
    // ground left wooded one tree it used to clear (`clearOfBuildings`)
    // stands, in eight frames, and the structures are #1565's 16 fewer.
    //
    // ⚠️ **#1566 moved this control too (and its variants, as above), and it was `0be00237` / `a196f437`,
    // 6 960 natural items in 1 020 places until then**: its structures are the
    // sweep's above, whose commercial centre moved, and with the ground left
    // wooded one tree `clearOfBuildings` held off the house that stood on a
    // plot beside the crossroads stands beside the row of shops there now, a
    // metre nearer the road, in eight frames.
    const wooded = sweep(true);
    const natural = wooded.filter((item) =>
      (SCATTER_KINDS as readonly string[]).includes(item.kind),
    );
    // ⚠️ #2101 moved its heights, as above, and nothing else: `01218942`
    // until then, the plan digest and the counts unmoved.
    // ⚠️ #2428 moved this control, and it was `f3e6a32b` / `37f179e3`, 6 968
    // natural items in 1 021 places until then: a tree is kept off a side road
    // by its drawn reach as a radius (`scene.ts` §`sideRoadNaturalMargin`), so
    // with the ground left wooded one tree beside a village's crossroads is
    // cleared, in eight frames. The sweep above is unmoved.
    // ⚠️ #2761 moved its heights, as above, and nothing else: `53189e8b`
    // until then, the plan digest and the counts unmoved.
    // ⚠️ #3319 moved this control, and it was `230001cd` / `d5ae6e37`, 6 960
    // natural items in 1 020 places until then: the same 66 street trees as
    // the sweep above (a street tree is not #1534's to clear, so the control
    // keeps the same ones), counted among the natural kinds, and 43 natural
    // items fewer, ceding the budget to them. The structures are unmoved.
    // ⚠️ **#3319's review moved it, and it was `619bb258` until then**: a
    // street tree is spaced by the road's odometer, as the lamp posts are,
    // not by its walk's own length, which this fixture's 400 m arc makes about
    // 1 % longer or shorter, so a village's trees each side moved along by
    // under a metre (0.15 m to 0.8 m measured on such an arc). The counts
    // below did not move.
    // ⚠️ **#4631 moved this control, and it was `e67fb1ae` / `53e25351`,
    // 6 983 natural items in 1 029 places until then**: nothing is in leaf
    // over a pavement at head height (`walked-ground.ts`), so with the
    // settlements' ground left wooded four firs that stood 1.7 m to 2.7 m
    // behind a village's pavement, each with a skirt wider than that, are
    // left out, in 22 sightings. The sweep above, where that ground is
    // cleared already, is unmoved, and so are the structures.
    // ⚠️ **And `f2bd1adb` until #4740**, for the sweep's reason: the heights
    // of its walls, hedges and fences, each lowered onto its lower end.
    // ⚠️ **And `9955ad44` until #4774**, for the sweep's reason: each now at
    // the middle of the line between its ends' ground (`62241eb9` before and
    // after with those kinds' heights left out).
    // ⚠️ **And `ffc790da` until #4775**, for the sweep's reason: the heights
    // of its houses and rows of shops (`320c99ae` before and after with
    // those two kinds' heights written as `h`).
    // ⚠️ **And `dcebd2d6` until #4789**, for the sweep's reason: heights only.
    // ⚠️ **#4833 moved this control, for the sweep's reason, and it was
    // `6e9f3d1c` / `39211790`, 6 961 natural items in 1 025 places until then.**
    // ⚠️ `47b452f5` until #4907, for the sweep's reason: plants' heights alone.
    // ⚠️ `2cf00186` and `91c89cdc` until #4810, for the sweep's reason: the
    // house models' heights alone.
    expect(digest(wooded.map(serialise))).toBe('f90bd28f');
    expect(digest(wooded.map(serialiseBuilt))).toBe('82144f05');
    // ⚠️ And `ab1429af` until #3319's review, for the same reason.
    expect(digest(wooded.map(serialisePlan))).toBe('b3dc49b1');
    expect(natural.length).toBe(6340);
    expect(new Set(natural.map((item) => `${item.x},${item.z}`)).size).toBe(1011);
    expect(wooded.length - natural.length).toBe(1901);
  });

  it('stands its billboards where it stood them — #976', () => {
    // `billboards.test.ts` holds what a billboard must be — outside a bend,
    // clear of the road and of what is built — and nothing there says WHERE
    // one stands, so a change to the chance, the jitter, the lateral, the yaw
    // or the bend rule would move every billboard with every gate green. This
    // pins them, taken on `main` before #976 changed anything: 12 sightings
    // of 4 boards over 80 frames of a 12 km winding road, and the first and
    // last written out, so a red run says what moved.
    const lines = billboardSweep().map(serialiseBillboard);
    expect(lines).toHaveLength(12);
    expect(new Set(lines).size).toBe(4);
    expect(lines[0]).toBe('65.920 2283.473 -1.189 -1 3471.271');
    expect(lines.at(-1)).toBe('26.951 6455.283 -0.995 -1 9768.294');
    expect(digest(lines)).toBe('d00bf54c');
  });

  it('places a world at all, so the digest is not over an empty sweep', () => {
    // 7 680 items over 32 frames, standing in 1 120 distinct places — an item is
    // placed again in every frame that can still see it, which is what makes
    // this a sweep rather than a snapshot.
    //
    // ⚠️ **7 680 in 1 233 places before #348, 6 291 in 839 after it, and 7 680
    // in 1 120 since #351.** The drop was #348's whole content and the recovery
    // is #351's: the grid went from ten metres to twenty and back to twelve, a
    // clustering that left half the route bare was brought back to a quarter of
    // it, and the band went from 16 m to 35 m to 25 m to 15 m.
    //
    // ⚠️ **#353 took the band from 25 m to 15 m and moved NEITHER of these two
    // numbers**, which is not luck and is the clearest available statement of
    // what that constant does. The band decides how far from the centreline an
    // item stands and plays no part in deciding whether one is placed, so the
    // sweep offers the same 1 120 places, the budget binds on the same 32
    // frames, and only the digest above moves. The issue's own expectation was
    // the opposite; `scatter.test.ts` §"how much is placed does not depend on
    // how deep the band is — #353" is where that is asserted.
    //
    // ⚠️ **#355 took the verge from 6 m to 3 m and moved neither of them
    // either**, for the same reason and with the same value as evidence: the
    // verge is where the band *starts*, so like its depth it is spent on the
    // lateral offset after an item has already been kept. Two constants have
    // now been moved in turn with these two numbers unchanged, which is a
    // stronger statement about `fillCell` than either change made alone.
    //
    // ⚠️ **The item count is 7 680 again for a reason that is not a
    // coincidence, and reading it as one would be the trap here.** It is
    // 32 × 240: the budget binds on every frame of this sweep, exactly as it
    // did before #348 and did **not** between the two. Two arrangements that
    // both saturate the budget agree on this number and on nothing else, which
    // is why the count of distinct *places* sits beside it — 1 233, 839, 1 120
    // are three different worlds.
    //
    // ⚠️ **Counted over the natural scenery since #460**, which is the
    // population the sentences above describe: a frame now carries a village's
    // buildings and its fields' boundaries in front of the scenery, on a budget
    // of their own. #460 changed the natural count too, and by a mechanism worth
    // stating: nothing it did places a tree less often, but a tree that would
    // stand in a garden is taken out AFTER the budget is spent
    // (`settlements.ts` §`clearOfBuildings`), so the frames beside the village
    // carry a little under 240. That is why the distinct places fell from
    // 1 120 to 1 018: the village's gardens are cleared. The valley floor's
    // one-in-seventeen scattered buildings did not take their places with
    // them — the same hash streams pick a tree or a shrub there instead.
    const natural = placed.filter((item) =>
      (SCATTER_KINDS as readonly string[]).includes(item.kind),
    );
    //
    // ⚠️ **6 946 in 1 018 places until #571**, which moved every house a few
    // centimetres with the road it faces: one tree that a garden used to
    // clear stands just outside it now, in six frames.
    //
    // ⚠️ **6 952 in 1 019 places until #1534**, which clears a settlement's
    // whole ground — its plots, front gardens and back gardens — where #460
    // cleared only a ring round each building: 51 places beside the village,
    // seen 291 times over the sweep, and the structures unmoved.
    //
    // ⚠️ **6 661 in 968 places until #3319**: its 66 street trees are a
    // natural kind (`tree-broadleaf`) and are counted here, and the natural
    // scenery cedes 29 items of the budget to them.
    //
    // ⚠️ **6 698 in 977 places until #4833**, whose budget draws nothing it has
    // no room for further on. Of the places, 14 are never drawn at all.
    expect(natural.length).toBe(6114);
    expect(new Set(natural.map((item) => `${item.x},${item.z}`)).size).toBe(963);
    // ⚠️ 1 917 until #1565, whose crossroads takes each village's middle plot.
    expect(placed.length - natural.length).toBe(1901);
  });

  it('changes WHAT stands somewhere and not WHERE — #367', () => {
    // ⚠️ **The digest above is the evidence for this, and it did not move.**
    // #367's fourth criterion asks for `arrangement-unchanged.test.ts` to be
    // *"confronted deliberately"*, and the confrontation came out the best way
    // it could: a variant is drawn from a hash stream of its own, so adding it
    // read a part of the slot hash that none of the seven quantities above it
    // reads and changed none of their answers. `e80be45a` is the number #355
    // left behind, unchanged by #367 — so unlike #348, #351, #353 and #355,
    // **this issue is one the digest is evidence about** rather than one it
    // merely records.
    //
    // What follows is the other half: the variants are really there. A field
    // that existed and was always zero would leave the digest equally unmoved
    // and would be the world #367 exists to replace.
    const slots = new Set(placed.map((item) => item.variant));

    expect(slots.size).toBe(SCATTER_VARIANT_SLOTS);
    for (const kind of SCATTER_KINDS) {
      const ofKind = placed.filter((item) => item.kind === kind);

      expect(new Set(ofKind.map((item) => item.variant)).size, kind).toBeGreaterThan(1);
    }
  });

  it('still uses every kind `scatter.ts` can place', () => {
    // A model swap that dropped a kind would leave a digest that is *different*
    // rather than one that is wrong-looking, and this is what names which.
    // ⚠️ Since #460 `building` is not one of them — `settlements.ts` places it —
    // so the natural kinds are checked here and the built ones below.
    const natural = placed.filter((item) =>
      (SCATTER_KINDS as readonly string[]).includes(item.kind),
    );
    expect([...new Set(natural.map((item) => item.kind))].sort()).toEqual(
      [...SCATTER_KINDS].sort(),
    );
  });

  it('carries a village and its fields on this fixture — #460', () => {
    // The fixture's first 500 m are the level valley floor #348 put there for a
    // building to stand on, and since #460 that is a village: houses, a row of
    // shops, a church and a signpost at each way in, with its fields walled,
    // hedged and fenced up the climb. No farmstead falls on the first 1.5 km of
    // it; `settlements.test.ts` covers the barn and the shed.
    const built = new Set(
      placed
        .filter((item) => (STRUCTURE_KINDS as readonly string[]).includes(item.kind))
        .map((item) => item.kind),
    );
    expect([...built].sort()).toEqual(
      ['building', 'church', 'fence', 'hedge', 'shop-row', 'signpost', 'wall'].sort(),
    );
  });

  it('places its first, middle and last item exactly where it did', () => {
    // Three written-out anchors beside the digest, so a failure says *what*
    // moved rather than only *that* something did.
    const first = placed[0];
    const middle = placed[Math.floor(placed.length / 2)];
    const last = placed[placed.length - 1];

    // ⚠️ `0.000` before #458: the first building stood at the road's height
    // and stands 0.25 m below it now, at the foot of the verge, which is where
    // the flat quad under it always was — so it is the one item whose ground
    // did not actually move.
    // ⚠️ Since #460 the first item of the sweep is a village's first house,
    // facing the road, where it was a building the scatter stood at 78 m.
    // ⚠️ Since #571 each of them is where the drawn road puts it: the house
    // 5 cm and the last conifer 28 cm from where they were, and the middle
    // item is a different one, because the tree a garden no longer clears
    // (above) makes the sweep six items longer and moves where its middle is.
    // ⚠️ Since #4775 that house, a model, has its floor on the lowest ground
    // under its corners, 0.15 m under the ground at its point (`-0.284` before).
    expect(first === undefined ? '' : serialise(first)).toBe(
      'building 32.895 -0.437 193.409 2.058 1.000',
    );
    // ⚠️ Since #1534 the middle item is a different one again, for #571's
    // reason the other way round: the cleared village makes the sweep 291
    // items shorter. The first and last did not move.
    // ⚠️ And since #1565, 16 structures shorter (the crossroads), so the
    // middle is a different item once more; the first and last did not move.
    // ⚠️ And since #3319 (`tree-conifer 779.333 23.179 173.764 5.459 0.741`
    // until then), 37 items longer (its street trees, less what they took of
    // the budget), so the middle is another again; the first and last did not move.
    // ⚠️ And since #4833 the middle and the last (`tree-broadleaf 679.466
    // 17.846 266.489 5.600 1.233` and `tree-conifer 696.874 42.979 -291.754
    // 0.240 1.178` until then): the budget leaves out more, and what it leaves
    // is in the road's order, where it was in the order it was wanted in.
    expect(middle === undefined ? '' : serialise(middle)).toBe(
      'tree-conifer 752.680 21.388 210.989 5.205 0.857',
    );
    expect(last === undefined ? '' : serialise(last)).toBe(
      'shrub 429.785 45.964 -415.741 1.634 1.212',
    );
    // ⚠️ #2101 moved all three heights and nothing else: `-0.280`, `23.185`
    // and `42.982` until then. Each item stands at the height of the drawn
    // ground's highest triangle under it (`landform.ts` §`standingOnGround`)
    // rather than at `terrainHeightAt`'s, which the rows the mesh is built
    // from cut a few millimetres under or over.
    // ⚠️ #4907 moved the middle's and the last's (`21.384` and `45.958`): a
    // plant's ground is asked with the rider just short of it, whatever frame
    // asks.
  });
});
