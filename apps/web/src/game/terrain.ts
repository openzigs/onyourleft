// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The road, as geometry, generated from #89's route profile.
 *
 * ## There is no world here, and that is the design
 *
 * ADR 0008 **D-5** settles the camera: a **fixed chase camera** over terrain
 * generated from the imported route. A free camera is out of scope, and
 * reopening it is a change to that ADR rather than an implementation detail.
 * What that buys is taken here: the geometry built is a **corridor along the
 * route**, a few hundred metres of it at a time, rather than a scene.
 *
 * ⚠️ **This paragraph used to add that the fixed camera "removes the culling
 * problem, the LOD problem and the visible-rider problem simultaneously" —
 * #91's words, and D-5's — and two of those three have since stopped being
 * true.** A reviewer who remembers the old sentence is reading the old file.
 * #244 put scenery beside the road, which unlike a road ribbon is not always in
 * front of you and does have to be culled: `three-renderer.ts`
 * §`lateralReachMetres` is the cull. #245 then made scenery density a rung on
 * `QUALITY_LADDER`, which is level-of-detail under another name. What survives
 * is the **visible-rider** third, untouched, and the corridor itself — nothing
 * in THIS file needs a cull or a level of detail, because the road ribbon is
 * still built only where the rider is about to be. ADR 0008 is amended to say
 * the same thing rather than left asserting the old one: see its
 * `## Amendments` entry of **2026-09-16**, appended by #246.
 *
 * ⚠️ **#19 and ADR 0009 forbid deriving any world asset, course geometry,
 * texture or model from another product.** Nothing here is derived from
 * anything: every vertex is computed from the rider's own imported GPX, through
 * `packages/domain`'s route profile. That is not a licensing technicality that
 * happens to hold — it is why the epic can ship with no art budget at all, and
 * #91 says so: *"one real route from GPX terrain, stylised corridor, not a
 * designed fictional world"*.
 *
 * ## Why a local projection and not a map projection
 *
 * The route arrives as latitude and longitude. A renderer needs metres. Over the
 * few kilometres a route covers, an equirectangular projection about the route's
 * own first point is accurate to well under the width of the road, and it has
 * the property a map projection does not: **it is centred on this route**, so
 * the coordinates stay small and single-precision floats — which is what a
 * `Float32Array` vertex buffer holds — keep their precision. A Web Mercator
 * coordinate near the poles would not.
 *
 * ⚠️ It is deliberately **not** `packages/domain`'s distance maths. That answers
 * "how far apart are these two points", to a tolerance the segment matcher
 * depends on. This answers "where do I put this vertex", where being a
 * centimetre out is invisible and being slow is not.
 */

import {
  degreesLatitude,
  degreesLongitude,
  distanceOnRoute,
  elevationAt,
  geographicPosition,
  gradeAt,
  positionAt,
  type GeographicPosition,
  type RouteProfile,
} from '@onyourleft/domain';

/**
 * Metres per degree of latitude.
 *
 * The WGS-84 meridian arc over the whole sphere divided by 360. Constant enough
 * for a corridor: it varies by about 1% between the equator and the poles, which
 * over a 400 m view distance is four metres of scale error in a scene with no
 * absolute reference in it.
 */
const METRES_PER_DEGREE_LATITUDE = 111_320;

/** How wide the road is drawn, in metres. */
export const ROAD_WIDTH_METRES = 7;

/**
 * How far ahead of the rider the corridor is built.
 *
 * 400 m at a plausible 12 m/s is a little over thirty seconds of road, which is
 * enough that the far end is always beyond where a rider is looking and never so
 * much that the buffer is rebuilt for geometry nobody sees.
 *
 * ⚠️ **This used to end "there is no fog and nothing to cull, because there is
 * nothing outside the corridor to draw", and both halves of that have since
 * stopped being true.** #241 gave the world fog, and #244 put scenery beside
 * the road — which, unlike a road ribbon, is not always in front of you and
 * does have to be culled. `three-renderer.ts` §`lateralReachMetres` is the
 * cull, and it is bounded by this constant twice over so the belt and the
 * corridor cannot drift apart: once along the road, and once — since #269 —
 * across it, because nothing this far away is less than three-quarters faded
 * into the horizon at any fog density `world.ts` can produce. ADR 0008 D-5
 * makes the same claim this sentence did and is amended by #246.
 */
export const VIEW_AHEAD_METRES = 400;

/** How far behind the rider the corridor keeps, so the chase camera sees road. */
export const VIEW_BEHIND_METRES = 60;

/**
 * How far apart the corridor's centreline points are, in metres: **2** — #543.
 *
 * ⚠️ **A drawing density, and it used to be the profile's own grid.** Until
 * #543 the corridor stepped in whole profile grid points, about 10 m, so a
 * bend was drawn as ten-metre straights meeting at whatever angle the route
 * turned through there. On a route from a planner — a sample every 20 to 100 m
 * and 25° to 45° of turn at each — that is the owner's *"odd angles"* on the
 * Pixel Tablet, 2026-09-25: a joint in the edge lines every ten metres, each a
 * whole corner of the source file. No step fixes that on its own (a corner
 * drawn finely is still a corner — {@link BEND_SMOOTHING_METRES} is what rounds
 * it), and no smoothing fixes it at ten metres, because a turn spread over
 * twenty metres of road is still two joints.
 *
 * Two metres puts {@link MAXIMUM_CORRIDOR_JOINT_DEGREES} within reach of a real
 * bend: a genuine 20 m-radius corner turns 5.7° every two metres of road, and
 * the road cannot be drawn smoother than the road is.
 *
 * ⚠️ **What it costs**: the corridor is 131 points rather than 47 at the
 * default reach — 106 of them two metres apart, from 60 m behind the rider to
 * {@link CORRIDOR_DENSE_AHEAD_METRES} ahead — and the ground beside it
 * (`landform.ts`) is built on every one, so its triangles rise by the same
 * factor. The figures are in #543's pull request.
 */
export const CORRIDOR_STEP_METRES = 2;

/**
 * How far ahead of the rider the corridor keeps {@link CORRIDOR_STEP_METRES},
 * in metres: **150** — #543. Beyond it, and to the far end, a point per grid
 * step as before.
 *
 * ⚠️ **A cost decision, measured.** The ground beside the road (`landform.ts`)
 * is built on every corridor point, so its JavaScript cost is proportional to
 * them — and the first cut of #543 drew all 460 m at two metres, 231 points
 * against 47: a whole scene frame went from about 1.0 to about 3.1 ms on a
 * laptop on a route with water, and three suites already near their timeouts
 * went past them in CI's coverage run. 150 m ahead is where a bend still fills
 * a good part of the frame; past it the seven-metre road is a few tens of
 * pixels across, and its corners are the smoothed road's own, seen at ten
 * metres rather than the source file's.
 */
export const CORRIDOR_DENSE_AHEAD_METRES = 150;

/**
 * Over how much road either side of a point its drawn position is averaged,
 * in metres: **10** — #543.
 *
 * The drawn centreline at route distance `d` is the mean of the route's own
 * centreline over `[d − 10, d + 10]`: a box filter, computed exactly (see
 * {@link drawnGroundPosition}). A corner of `θ` in the source file becomes a
 * turn spread over twenty metres, and on a straight — any straight, of any
 * length — the mean of a line is the line, so nothing moves there at all.
 *
 * ⚠️ **It cuts corners, and by how much is the trade.** At a sharp corner of
 * `θ` the drawn road passes `(10 / 2)·sin(θ / 2)` metres inside the source's
 * vertex: 1.3 m at 30°, 1.9 m at 45°, 3.5 m at 90°. On a true arc of radius
 * `R` it runs about `10² / (6R)` inside it, 0.8 m at 20 m. A real road is
 * round where its file is angular, so inside the vertex is where the road
 * actually is. A wider window rounds more and cuts more.
 *
 * ⚠️ **Since #571 nothing beside the road pays for the cut**, and a reviewer
 * who remembers this comment arguing that the scatter's verge absorbs it is
 * reading the old one. The argument was that trees stood beside the ROUTE and
 * the cut came out of the 3 m verge, which held to 45°; at a planner's 90°
 * corner it did not — a conifer 0.18 m from the drawn centreline, measured
 * by `corner-placement.test.ts`. The scenery, the field boundaries and the
 * buildings stand beside the DRAWN road since (see {@link drawnRoadFrame}),
 * and are clear of its carriageway to 110°. Beyond that the scatter folded
 * across the corner's other leg — which predated #543 — until #613 held every
 * scatter item off ANY stretch of the drawn road (`road-grid.ts`
 * §`distanceToDrawnRoad`); `corner-placement.test.ts` holds 150°.
 *
 * ⚠️ **The DRAWN road, never the ridden one.** A point keeps the route
 * distance it was built for (`CorridorPoint.distance`), and its height and
 * gradient are read there, on the centreline: the trainer's grade, distance,
 * "To go", the ghost and the pacer's gap do not see this (docs/agents/game.md §2's
 * racing-line note; `line-on-the-road.test.ts`). The scenery's PLACEMENT did
 * not see it either until #571, which is why #543 left the arrangement digest
 * where it was and #571 moved it.
 */
export const BEND_SMOOTHING_METRES = 10;

/**
 * The most the drawn road may turn between one corridor segment and the next
 * on a planner's route, in degrees: **8** — #543's stated bound.
 *
 * Held by `terrain.test.ts` on `route-fixtures-testing.ts` §`plannerRoute` — a
 * road of 20 m to 60 m bends exported the way a route planner exports one —
 * and by the browser gate, which reads a bend back off the drawing buffer.
 * The road's own curvature is the floor under it: a 20 m bend turns 5.7°
 * every {@link CORRIDOR_STEP_METRES}, and the rest is the corners the source
 * file put in it, spread over {@link BEND_SMOOTHING_METRES}.
 *
 * @test-facing the bound `terrain.test.ts` and `bend.browser.spec.ts` hold the
 * drawn road to; nothing in the corridor's construction reads it.
 */
export const MAXIMUM_CORRIDOR_JOINT_DEGREES = 8;

/**
 * The most quads the corridor is ever built from.
 *
 * The mobile budget is **draw calls, overdraw and fill rate, not triangles**
 * (#91), so this is not really a triangle budget — it is a bound on the work the
 * *rebuild* does, which happens on the JavaScript thread that GATT notifications
 * also arrive on. A corridor of 460 m at the profile's 10 m grid is 46 grid
 * steps, and since #543 the 21 of them within
 * {@link CORRIDOR_DENSE_AHEAD_METRES} are each drawn as five
 * {@link CORRIDOR_STEP_METRES} pieces: 130 quads. The grid is still strided
 * when a fine profile would pass this, and a step is never split so finely
 * that the pieces would.
 *
 * ⚠️ **Until #543 the corridor was 46 quads and this left "an order of
 * magnitude of headroom"**; a reviewer who remembers that is reading the old
 * file. #543 spent some of it.
 */
export const MAXIMUM_CORRIDOR_QUADS = 256;

/**
 * How many vertex columns the ribbon carries across its width: **six**.
 *
 * Three lanes — left edge line, carriageway, right edge line — and each lane
 * gets **its own pair** of columns rather than sharing one with its neighbour.
 * That duplication is the whole mechanism: a vertex colour is interpolated
 * across the triangle it belongs to, so a shared boundary vertex would smear
 * the edge line's colour three metres into the carriageway. Two coincident
 * vertices with different colours give a hard edge, which is what a painted
 * line is.
 *
 * @see roadCorridor for the layout, and {@link COLUMN_OFFSETS} for the metres.
 */
export const ROAD_COLUMNS = 6;

/**
 * How wide each edge line is, in metres: 0.15.
 *
 * ⚠️ **This repository's own choice, and nothing was consulted for it** —
 * #240's BR-1 and ADR 0009 L2. It is stated as a fraction of the road rather
 * than derived from anything: about one fiftieth of {@link ROAD_WIDTH_METRES},
 * which is wide enough to survive being a pixel or two at the far end of the
 * corridor and narrow enough that it takes no carriageway away from the
 * gradient cue.
 */
export const EDGE_LINE_WIDTH_METRES = 0.15;

/** How wide the centre line is, in metres. The same choice as the edge lines. */
export const CENTRE_LINE_WIDTH_METRES = 0.15;

/**
 * How far apart the starts of two centre-line marks are, in metres: **10**.
 *
 * ⚠️ **Provenance, because #240's BR-1 asks for it and ADR 0009 L2 forbids one
 * particular answer.** This number was **not** measured from another product's
 * road, and no other product was opened to arrive at it. It is this
 * repository's own choice, and the reasoning is: the period is what a rider
 * reads speed off, so it wants to be a round number in the units the route is
 * already measured in — and `packages/domain`'s `PROFILE_RESOLUTION_METRES` is
 * 10, so one dash period is one profile grid cell at the nominal resolution.
 * At a plausible 30 km/h a mark passes every 1.2 s, which is slow enough to
 * count and fast enough to feel.
 *
 * ⚠️ **It is a constant of its own and deliberately NOT a reference to
 * `profile.resolution`.** That field is the route's *actual* spacing, stretched
 * so the grid's last sample lands on the route's end — it differs from 10 by up
 * to half a metre from one route to the next, and a fine import sets it to 1.
 * A period that followed it would make the dash spacing a property of the file
 * the rider imported, which is exactly the false speed cue #242's first
 * criterion is written against.
 */
export const CENTRE_LINE_PERIOD_METRES = 10;

/**
 * How much of each period is painted, in metres: 4 of the 10.
 *
 * This repository's own choice on the same terms as the period above. Long
 * enough to read as a mark rather than a dot at the far end of the corridor,
 * short enough that the gap is the larger half and the pattern reads as
 * broken rather than as a solid line with notches in it.
 */
export const CENTRE_LINE_MARK_METRES = 4;

/**
 * How far above the road surface a centre-line mark is drawn, in metres: 0.05.
 *
 * ⚠️ **A depth-buffer allowance, not a paint thickness.** Real thermoplastic is
 * about 3 mm, and 3 mm would z-fight: with the camera's 0.5 m near plane and a
 * 24-bit depth buffer, the depth resolution at the far end of a
 * {@link VIEW_AHEAD_METRES} corridor is around 2 cm, so anything closer than
 * that to the surface it sits on flickers between the two. Five centimetres
 * clears it with margin and is invisible from a camera three metres up.
 *
 * The alternative — `polygonOffset` on the material — is not available here,
 * because the whole road is **one material on one mesh** (#242's fifth
 * criterion) and a material-level offset would lift the carriageway too.
 */
export const CENTRE_LINE_LIFT_METRES = 0.05;

/**
 * The gradient at which the surface tint reaches its extreme, in percent: 12.
 *
 * This repository's own choice. Twelve percent is about as steep as a paved
 * road a rider would put on a route gets for any distance, so the tint uses its
 * whole range over the gradients a real route actually contains rather than
 * spending most of it on gradients nothing produces. Steeper than that is
 * clamped — see {@link roadTint}.
 */
export const GRADIENT_TINT_FULL_SCALE_PERCENT = 12;

/**
 * The road surface on the flat. Unchanged from #91, where it was the whole road.
 *
 * ⚠️ It lives here rather than in `three-renderer.ts` now, because the surface
 * is no longer one colour: every vertex carries its own, derived from the
 * gradient at the point it sits on. The renderer's material is white and the
 * colours arrive as vertex data, which is what keeps the whole road one draw
 * call.
 */
export const ROAD_COLOUR = 0x3f4a5a;

/** The surface at {@link GRADIENT_TINT_FULL_SCALE_PERCENT} uphill, or steeper. */
export const ROAD_COLOUR_STEEPEST_CLIMB = 0x1c2430;

/** The surface at {@link GRADIENT_TINT_FULL_SCALE_PERCENT} downhill, or steeper. */
export const ROAD_COLOUR_STEEPEST_DESCENT = 0x77879c;

/** Paint: the edge lines and the centre-line marks. */
export const MARKING_COLOUR = 0xf2f0e6;

/**
 * The least the steepest climb and the steepest descent may differ by, as a
 * WCAG 2.2 contrast ratio: **3**.
 *
 * ⚠️ **The gradient cue must be readable without colour vision**, and this is
 * the assertion that makes that a fact rather than an intention. A tint that
 * moved hue alone — blue for up, red for down, at the same lightness — scores
 * about 1 here and fails, which is the point: `views/AnalysisView.tsx` encodes
 * nothing in colour, and `port.ts` gives each rider marker a shape as well as a
 * colour, *"colour alone fails a rider with a colour-vision deficiency and
 * washes out in sunlight"*. A road surface cannot be given a shape, so it is
 * given luminance instead.
 *
 * Three is not an invented number: it is WCAG 2.2 SC 1.4.11's threshold for a
 * non-text graphic, which `design/contrast.ts` already exports as
 * `AA_LARGE_TEXT_OR_NON_TEXT`. `terrain.test.ts` asserts against that export
 * rather than against this sentence, so the two cannot drift.
 *
 * @test-facing a bound `terrain.test.ts` holds the gradient tints to; the tints
 * themselves are authored colours and read nothing from it.
 */
export const MINIMUM_TINT_CONTRAST_RATIO = 3;

/**
 * How much the road's procedural surface detail may lighten or darken it, as a
 * share either way: **0.15** — #425.
 *
 * ⚠️ **The road's colour is information** — {@link roadTint} is how a rider
 * reads the climb ahead — so the grain `three-renderer.ts` draws over it is
 * bounded here, beside the tint it modulates, and `terrain.test.ts` holds the
 * worst case to {@link MINIMUM_TINT_CONTRAST_RATIO}: the steepest descent
 * darkened by this much against the steepest climb lightened by it. At 0.15
 * the pair still measures about 3.6 against the 3 the cue needs; 0.08 was
 * tried first and the browser gate could barely find it on the tarmac.
 */
export const ROAD_SURFACE_GRAIN = 0.15;

/** Half the road, in metres, since every offset below is measured from the centre. */
const ROAD_HALF_WIDTH_METRES = ROAD_WIDTH_METRES / 2;

/**
 * Where each of the {@link ROAD_COLUMNS} sits, in metres along the ribbon's own
 * normal from the centreline — to the rider's RIGHT.
 *
 * The pairs are `(0, 1)` the right edge line, `(2, 3)` the carriageway and
 * `(4, 5)` the left edge line; columns 1 and 2 are coincident, as are 3 and 4,
 * and that is deliberate — see {@link ROAD_COLUMNS}. ⚠️ **This said "metres
 * left of the centreline", and `(0, 1)` the left edge line, until #583**: the
 * world was drawn as a mirror of its map, so the normal was the map's left and
 * the screen's right. Since #583 it is the right on both.
 */
export const COLUMN_OFFSETS: readonly number[] = [
  ROAD_HALF_WIDTH_METRES,
  ROAD_HALF_WIDTH_METRES - EDGE_LINE_WIDTH_METRES,
  ROAD_HALF_WIDTH_METRES - EDGE_LINE_WIDTH_METRES,
  -(ROAD_HALF_WIDTH_METRES - EDGE_LINE_WIDTH_METRES),
  -(ROAD_HALF_WIDTH_METRES - EDGE_LINE_WIDTH_METRES),
  -ROAD_HALF_WIDTH_METRES,
];

/** The first column of the carriageway, which is the only lane the tint reaches. */
const FIRST_CARRIAGEWAY_COLUMN = 2;

/** The last column of the carriageway. */
const LAST_CARRIAGEWAY_COLUMN = 3;

/** A point on the road's centreline, in local metres, with the route distance it came from. */
export interface CorridorPoint {
  /** WEST of the projection origin — east is `−x` since #583. @see localGroundPosition */
  readonly x: number;
  /** Up, relative to the route's first elevation. */
  readonly y: number;
  /** North of the projection origin. */
  readonly z: number;
  /**
   * Where on the route this point is, wrapped into `[0, totalDistance]`.
   *
   * The geometry's own coordinate: it is what the elevation and the position
   * were read at, so on a loop two points a lap apart carry the same value
   * because they *are* the same place.
   */
  readonly distance: number;
  /**
   * The odometer reading this point was built for. **Not** wrapped.
   *
   * ⚠️ **Two fields rather than one, and #253 is what one cost.** A rider's and
   * a bot's distances are odometers — how far each has ridden in total — and
   * `pacer/gap.ts` requires them to stay that way, because a bot a full lap
   * ahead must read as a lap ahead rather than as level. {@link distance}
   * wraps, so matching an odometer against it made every corridor point compare
   * smaller than the value being searched for once either rider passed
   * `totalDistance`, and the rider and the bot were both drawn at the far end
   * of the corridor from lap two onward.
   *
   * So placement matches on this and geometry is read at {@link distance}, and
   * neither has to be bent to suit the other. `scene.ts` §`nearestPoint` is the
   * one consumer.
   */
  readonly along: number;
}

/** A ribbon of road, ready to become a vertex buffer. */
export interface RoadCorridor {
  /**
   * The centreline, in order: the points the road and the ground are drawn
   * on. Each is at the route distance it was built for, and where it is in
   * plan — except, coming up to a turning point after the frame has changed
   * pass, the drawn points of the far pass, which are moved towards the pass
   * the rider is on (#3061, @see towardTheRidersPass).
   */
  readonly centre: readonly CorridorPoint[];
  /**
   * The same points where they are in plan, before any was moved — #3061's
   * review: given only where {@link centre} moved one. `scene.ts` §`markerAt`
   * moves a rider drawn on the far pass's own line by as much as the road
   * under them was moved, so a bot already round the turn stays on the road;
   * and since #4594 the road, the ground and the water are laid across these
   * points' normals, not the moved ones' (@see corridorNormals).
   */
  readonly unmoved?: readonly CorridorPoint[];
  /**
   * The normals the road was laid across, two numbers a point — #4594: the
   * route's, {@link ribbonNormals} of {@link unmoved} where any point was
   * moved. Carried so that the ground and the water read the very array the
   * road was built on, and the road's edge is the ground's first column to
   * the bit by construction. Absent only on a corridor built by hand, where
   * {@link corridorNormals} works them out. @see corridorNormals
   */
  readonly normals?: Float64Array;
  /**
   * Given where the points near a turnaround were put at whole steps from its
   * tip (#3254, @see steadiedAtTurns) and its two legs run along each other
   * (@see legsRunAlong): the frame is at one, whether or not it
   * leaves a pass out ({@link retraced}). `landform.ts` §`seamReach` takes no
   * seam past the corridor's start once the rider has turned round in such a
   * frame, and §`runOnBehind` runs the ground there on — #4605.
   */
  readonly steadied?: true;
  /**
   * Every vertex of the road, three floats each.
   *
   * A flat `Float32Array` rather than an array of objects because this is what a
   * GPU buffer is, and building the objects only to flatten them is the
   * allocation this loop most wants to avoid.
   *
   * **One array for the whole road**, and that is #242's fifth criterion rather
   * than a convenience: the surface, the two edge lines and every centre-line
   * mark are in here together, so the renderer draws them with one mesh, one
   * material and one call. The first `centre.length * ROAD_COLUMNS` vertices
   * are the surface, in centreline order and then in column order; the rest are
   * the centre-line marks, four vertices each.
   */
  readonly vertices: Float32Array;
  /**
   * The colour of each vertex, three floats each, **linear-light**.
   *
   * ⚠️ **Linear, not the sRGB bytes the constants above are written in.** three
   * multiplies a vertex-colour attribute straight into the fragment's diffuse
   * colour — `color_fragment.glsl` is one line, `diffuseColor *= vColor` — and
   * that multiplication happens in the renderer's linear working space. A
   * material's own `color` is converted for you because `Color.setHex` is told
   * it was given sRGB; an attribute is not, so the conversion is done here.
   * Skipping it does not throw and does not fail a test: it just paints the
   * road about forty percent too bright.
   */
  readonly colours: Float32Array;
  /**
   * Triangles, as indices into {@link vertices}. Three per triangle.
   *
   * Produced here rather than in the renderer because the road is no longer a
   * single strip: it is three lanes and a variable run of marks, and the shape
   * of that index list is a property of the geometry this file builds.
   *
   * ⚠️ **Borrowed, not owned.** Unlike {@link vertices} and {@link colours},
   * this array is shared between every corridor built at the same configuration
   * — see {@link roadIndices}. Read it; a caller that wants to change it copies
   * it first.
   */
  readonly indices: Uint32Array;
  /**
   * How many quads the ribbon spans **along its length**. `centre.length - 1`.
   *
   * Unchanged in meaning by #242, and still the number
   * {@link MAXIMUM_CORRIDOR_QUADS} bounds: it is the cost of the rebuild, not
   * the triangle count. The lanes multiply the triangles and not the work of
   * deciding where the road goes.
   */
  readonly quadCount: number;
  /**
   * One byte a {@link centre} point: 1 where the point lies on a stretch of
   * road this corridor also draws nearer where the camera looks — the return of an
   * out-and-back, while the turning point is in the corridor — #1996. Such a
   * point's road ({@link indices}) and ground (`landform.ts`) are not drawn.
   * @see retracedRows
   */
  readonly retraced: Uint8Array;
  /**
   * #4982: how far on along the road the points stand from where they would, had
   * they gone with the rider: up to half a grid step either way, where the road
   * winds (@see windsAlong). Absent where they did.
   */
  readonly offView?: number;
  /**
   * #4989: the points as they would be had they gone with the rider, for a
   * ride that lays its riders across the points under them: given where it
   * asked ({@link roadCorridor}'s `ridden`) and the drawn ones stand still.
   * Everything that goes along the road is placed on these, and nothing is
   * drawn from them. @see riddenRoad
   */
  readonly ridden?: RiddenRoad;
  /**
   * #4990: how far past the point at or before them the rider is, on points
   * that go with the rider ({@link riddenRoad}): under a step of them, and the
   * same all ride. Nought on a corridor built by hand. @see roadPlaceAt
   */
  readonly riderPastPoint?: number;
}

/** The points a rider is laid across, and where they are before any was moved (#3061). */
export type RiddenRoad = Pick<RoadCorridor, 'centre' | 'unmoved'>;

/**
 * The points a ride's riders, its camera and what stands on its road are
 * placed on — #4989: the drawn road's own, except where those stand still
 * under a rider laid across them ({@link RoadCorridor.ridden}).
 *
 * Where both are given they are 3 cm apart at most for as far ahead as the
 * points of both are two metres apart, about 140 m. Beyond, each cuts the
 * bends between points ten metres apart, and not the same ones: up to 0.75 m
 * apart on bends of 14 m, all the way up the road. And they end up to half a
 * grid step, 5 m, from each other along it (#4991's review).
 *
 * ⚠️ **Never `centre` itself for something that is moving.** A place across
 * the road is laid off the direction of the piece of road under it. On points
 * that slide with the rider that piece turns as smoothly as the road; on
 * points that stand still it turns by up to 8° at once on a 14 m bend, and the
 * chase camera with it.
 */
export function riddenRoad(corridor: RiddenRoad & Pick<RoadCorridor, 'ridden'>): RiddenRoad {
  return corridor.ridden ?? corridor;
}

/** What {@link roadPlaceAt} reads of a corridor: its points, as a rider is laid on them. */
export type PlacesOnRoad = Pick<RoadCorridor, 'centre' | 'ridden' | 'riderPastPoint'>;

/** A place on the road, and which way the road runs there: {@link roadPlaceAt}'s answer. */
export interface RoadPlace {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly headingX: number;
  readonly headingZ: number;
}

/**
 * The tightest bend {@link roadPlaceAt} eases a heading round, metres of
 * radius: **2.5**. Tighter than that between two pieces of road, the road
 * doubles back (@see steadiedAtTurns), and there is no way between the two for
 * anything to be laid across. A planner's 147° corner is drawn at 3.4 m, and
 * at 5 here a cone on it jumped up to 1.05 m in a frame (`standing-pieces.test.ts`).
 */
const TIGHTEST_EASED_METRES = 2.5;

/**
 * Where the odometer reading `along` falls on the road, between the points a
 * ride's riders are laid on ({@link riddenRoad}), and the road's heading there.
 * `undefined` outside the corridor's span, or on a corridor with no length:
 * a piece off the frame's road is not drawn, rather than drawn at its end.
 *
 * What a Delivery round and a lap race stand their pieces on
 * (`delivery/in-view.ts`, `lap-race/in-view.ts`).
 *
 * ⚠️ **The heading is eased from each piece of road to the next, never the
 * piece's own** — #4990. The points slide with the rider, so a cone standing
 * still is on one two-metre piece and then on the next, up to 11° from it on
 * a planner's corner. Laid across the piece under it, it jumped sideways, by
 * up to 0.32 m in a frame 1.75 m from the middle of the road.
 *
 * ⚠️ **And read {@link RoadCorridor.riderPastPoint} back from `along`**, so
 * that at the rider it is the heading of the piece the rider is laid across
 * (`scene.ts` §`headingAt`), and what they meet is drawn where they meet it.
 * Read at `along`, it stood up to 0.23 m along the road from there.
 *
 * What stands still is drawn within 5 cm of one place on the three roads #4990
 * measured, and within 8 cm on a planner's 147° corner, for as far ahead as the
 * points are two metres apart ({@link CORRIDOR_DENSE_AHEAD_METRES}). Beyond,
 * they are ten apart: the road itself cuts each bend, not the same way from
 * one frame to the next, and what stands on it goes with it: by up to 2 m, no
 * more than 6 cm of it in a frame, on those three roads.
 * And it goes with a turnaround's far pass (@see towardTheRidersPass).
 */
export function roadPlaceAt(corridor: PlacesOnRoad, along: number): RoadPlace | undefined {
  const { centre } = riddenRoad(corridor);
  const last = centre.length - 1;
  if (last <= 0 || !Number.isFinite(along)) return undefined;
  if (along < (centre[0] as CorridorPoint).along) return undefined;
  if (along > (centre[last] as CorridorPoint).along) return undefined;
  const on = pieceAt(centre, along);
  const from = centre[on] as CorridorPoint;
  const to = centre[on + 1] as CorridorPoint;
  const share = shareOf(from, to, along);
  return {
    x: from.x + (to.x - from.x) * share,
    y: from.y + (to.y - from.y) * share,
    z: from.z + (to.z - from.z) * share,
    ...roadHeadingAt(corridor, along),
  };
}

/**
 * Which way the road runs at the odometer reading `along`, for what is laid
 * across it there: {@link roadPlaceAt}'s heading, whose notes say how it is
 * eased and why it is read {@link RoadCorridor.riderPastPoint} back. Outside
 * the corridor's span, the heading of its end; north on one with no length.
 *
 * Everybody on the road but the rider, where they are not on a drawn path, is
 * laid across it on this too (`scene.ts` §`markerAt`) — #4992: a bot gaining on the rider goes from one
 * piece of road to the next as a cone does, and jumped as one did.
 */
export function roadHeadingAt(
  corridor: PlacesOnRoad,
  along: number,
): Pick<RoadPlace, 'headingX' | 'headingZ'> {
  const { centre } = riddenRoad(corridor);
  const on = pieceAt(centre, along);
  const to = centre[on + 1];
  if (to === undefined) return { headingX: 0, headingZ: 1 };
  const back = along - (corridor.riderPastPoint ?? 0);
  return (
    easedHeading(centre, pieceAt(centre, back), back) ?? headingOf(centre[on] as CorridorPoint, to)
  );
}

/** The piece of road `along` is on: its first point's index, the first or last piece's past either end. */
function pieceAt(centre: readonly CorridorPoint[], along: number): number {
  let low = 0;
  let high = centre.length - 2;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((centre[middle] as CorridorPoint).along > along) high = middle - 1;
    else low = middle;
  }
  return low;
}

/** How far `along` is from one point to the next, `0` to `1`. */
function shareOf(from: CorridorPoint, to: CorridorPoint, along: number): number {
  const span = to.along - from.along;
  return span > 0 ? Math.min(1, Math.max(0, (along - from.along) / span)) : 0;
}

/** Which way the road runs from one point to the next; north where they are one place. */
function headingOf(
  from: CorridorPoint,
  to: CorridorPoint,
): Pick<RoadPlace, 'headingX' | 'headingZ'> {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const length = Math.hypot(dx, dz);
  return length > 0
    ? { headingX: dx / length, headingZ: dz / length }
    : { headingX: 0, headingZ: 1 };
}

/**
 * The heading at `along`, on the piece of road from point `index`: that
 * piece's where it starts, turning to the next one's by its end. `undefined`
 * where there is no turning from one to the other: at the corridor's end, past
 * a finish, where the points are one place, and where the road doubles back.
 * @see roadPlaceAt
 */
function easedHeading(
  centre: readonly CorridorPoint[],
  index: number,
  along: number,
): Pick<RoadPlace, 'headingX' | 'headingZ'> | undefined {
  const from = centre[index] as CorridorPoint;
  const to = centre[index + 1] as CorridorPoint;
  const beyond = centre[index + 2];
  if (beyond === undefined || (to.x === beyond.x && to.z === beyond.z)) return undefined;
  const here = headingOf(from, to);
  const next = headingOf(to, beyond);
  const turn = Math.atan2(
    here.headingX * next.headingZ - here.headingZ * next.headingX,
    here.headingX * next.headingX + here.headingZ * next.headingZ,
  );
  // A piece's heading is the road's at its middle, so the two are this far apart.
  if (Math.abs(turn) * TIGHTEST_EASED_METRES > (beyond.along - from.along) / 2) return undefined;
  const eased = Math.atan2(here.headingX, here.headingZ) - turn * shareOf(from, to, along);
  return { headingX: Math.sin(eased), headingZ: Math.cos(eased) };
}

/** Where the projection is centred, and what "up" is measured from. */
export interface CorridorOrigin {
  readonly latitude: number;
  readonly longitude: number;
  readonly elevation: number;
}

/**
 * Where a coordinate sits in the corridor's local metres, on the ground plane.
 *
 * ⚠️ **Exported so that `scatter.ts` (#243) projects with this projection rather
 * than with its own copy of it.** Two implementations of the equirectangular
 * projection is two sources of truth for where the world is, and a metre of
 * disagreement between them would put the scenery a metre off the road — which
 * is under the verge #243 puts between them, so it would show as trees in the
 * carriageway on one side and a bare strip on the other.
 *
 * `y` is not here because it is not a projection question: the road's height is
 * an interpolated elevation and the scenery's is the same one.
 *
 * ## ⚠️ East is `−x` — #583
 *
 * **North is `+z`, up is `+y`, and EAST is `−x`**, because three is
 * right-handed: a camera looking north (`+z`) with `+y` up has `−x` on its
 * right, and a map has east on the right going north. Put east on `+x`, as
 * this function did until #583, and the world is a MIRROR of its map — every
 * bend to the right on the road a rider knows is drawn turning left, and the
 * HUD's north-up plan (`hud/plan.ts`) disagrees with the screen about which
 * way the next bend goes. A reviewer who remembers `x` as east is reading the
 * old file.
 *
 * Mirroring HERE, rather than mirroring the camera or scaling the scene by −1,
 * is what keeps everything downstream a proper right-handed drawing: every
 * normal, winding, lean and crank is built from the corridor by rotation, so
 * none of them changed sign, and the renderer's face culling is untouched.
 * What did change is everything stated in the compass — `world.ts`'s sun —
 * which is why that negates its east component. Nothing measured ALONG the
 * road can move: distance, grade, the ghost and the trainer's commands are
 * read off the route in `packages/domain` and never off `x`.
 * `plan-agrees-with-world.test.ts` and `game.browser.spec.ts` §"#583" are the
 * gates.
 */
export function localGroundPosition(
  origin: CorridorOrigin,
  position: GeographicPosition,
): { readonly x: number; readonly z: number } {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((origin.latitude * Math.PI) / 180);
  return {
    x: (origin.longitude - position.longitude) * metresPerDegreeLongitude,
    z: (position.latitude - origin.latitude) * METRES_PER_DEGREE_LATITUDE,
  };
}

/**
 * Where `(x, z)` in `origin`'s local metres is on the earth — #4364:
 * {@link localGroundPosition}'s inverse, the arithmetic {@link reframedGround}
 * does first. A course's junction node is found in local metres, from its
 * corridor's streets, and handed to the scene as a position.
 */
export function geographicOfGround(
  origin: CorridorOrigin,
  x: number,
  z: number,
): GeographicPosition {
  return geographicPosition(
    degreesLatitude(origin.latitude + z / METRES_PER_DEGREE_LATITUDE),
    degreesLongitude(
      origin.longitude -
        x / (METRES_PER_DEGREE_LATITUDE * Math.cos((origin.latitude * Math.PI) / 180)),
    ),
  );
}

/**
 * `(x, z)` in `from`'s local metres, written into `out` in `to`'s — #3094:
 * {@link localGroundPosition}'s inverse for `from`, then it for `to`. Exact,
 * so a place read in two frames is one place.
 */
export function reframedGround(
  from: CorridorOrigin,
  to: CorridorOrigin,
  x: number,
  z: number,
  out: { x: number; z: number },
): void {
  const latitude = from.latitude + z / METRES_PER_DEGREE_LATITUDE;
  const longitude =
    from.longitude - x / (METRES_PER_DEGREE_LATITUDE * Math.cos((from.latitude * Math.PI) / 180));
  out.x =
    (to.longitude - longitude) *
    METRES_PER_DEGREE_LATITUDE *
    Math.cos((to.latitude * Math.PI) / 180);
  out.z = (latitude - to.latitude) * METRES_PER_DEGREE_LATITUDE;
}

/**
 * The frames profiles are drawn in where that is not their first point —
 * #2902. @see drawProfileIn
 */
const fixedFrames = new WeakMap<RouteProfile, CorridorOrigin>();

/**
 * Draws `profile` in `frame` rather than about its first point — #2902. An
 * open-world ride's view is trimmed behind the rider (`RollingRoute`'s header,
 * item 5), which moves its first point about once a kilometre; drawn about
 * that point, every trim moved the world's origin, so nothing planned in a
 * fixed frame — the map's tiles (`open-world/tile-plan.ts`) — could be drawn
 * where it is. `open-world/road.ts` hands every view it makes to this with the
 * session's start, so {@link corridorOrigin} answers that start for each, and
 * every reader of it (the road, the drawn line, the racing line, the scene)
 * draws the whole ride in one frame.
 */
export function drawProfileIn(profile: RouteProfile, frame: CorridorOrigin): void {
  fixedFrames.set(profile, frame);
}

/**
 * The projection origin for a route: its first grid point — or, since #2902,
 * the frame {@link drawProfileIn} fixed for it.
 *
 * Computed once per route and reused for every rebuild, because a projection
 * that moved with the rider would make the whole world shift under them.
 */
export function corridorOrigin(profile: RouteProfile): CorridorOrigin {
  const fixed = fixedFrames.get(profile);
  if (fixed !== undefined) return fixed;
  const first = profile.positions[0] as GeographicPosition;
  return {
    latitude: first.latitude,
    longitude: first.longitude,
    elevation: profile.elevations[0] as number,
  };
}

/**
 * Builds the stretch of road around `atDistance`.
 *
 * Called whenever the rider has moved far enough that the corridor's far end is
 * approaching — not every frame. The renderer decides that; this function is
 * pure and has no idea how often it is called.
 *
 * On a loop the corridor wraps: `distanceOnRoute` is what wraps, and it is the
 * same function #90's trainer driver uses to decide what gradient to send, so
 * the hill the rider sees and the resistance they feel come from one answer
 * rather than two that agree.
 */
export function roadCorridor(
  profile: RouteProfile,
  origin: CorridorOrigin,
  atDistance: number,
  options: {
    readonly aheadMetres?: number;
    readonly behindMetres?: number;
    /**
     * The road as it was drawn before #543: one point per grid step and the
     * route's own centreline, corners and all. The CONTROL — for
     * `browser/bend-harness.ts`, which requires it to kink, and for
     * `browser/loop-harness.ts`, whose #440 measurement is of the profile's
     * closure and was calibrated on this drawing. Nothing the product runs
     * passes it.
     */
    readonly unsmoothed?: boolean;
    /**
     * #3133: stretches of the road, as odometer readings `from` to `to`, where
     * neither its edge lines nor its centre-line marks are painted: a junction
     * the route turns through, between the mouths of the arm it comes in by
     * and the arm it leaves by (`junction-surface.ts`), so the lines stop at
     * the mouth instead of bending round the turn. None by default.
     */
    readonly unpainted?: readonly UnpaintedStretch[];
    /**
     * #4982: the points slide along the road with `atDistance` wherever it
     * runs, a winding stretch too (@see windsAlong). The CONTROL: nothing the
     * product runs passes it since #4989.
     */
    readonly slides?: boolean;
    /**
     * #4989: the ride lays its riders across the points under them and not on
     * the drawn path — a group ride, a Delivery round and a lap race — so it
     * is given {@link RoadCorridor.ridden} where the drawn points stand still.
     */
    readonly ridden?: boolean;
  } = {},
): RoadCorridor {
  const ahead = options.aheadMetres ?? VIEW_AHEAD_METRES;
  const behind = options.behindMetres ?? VIEW_BEHIND_METRES;
  const span = ahead + behind;

  // The grid step: whole profile grid points, strided to stay inside
  // MAXIMUM_CORRIDOR_QUADS. It still decides how FAR the corridor reaches —
  // the last whole grid step inside the span — because that is what the
  // scenery is windowed by (`scene.ts` §`scatter`), and #543 changes how the
  // road is drawn and not what stands beside it.
  const resolution: number = profile.resolution;
  const wantedPoints = Math.floor(span / resolution) + 1;
  const stride = Math.max(1, Math.ceil((wantedPoints - 1) / MAXIMUM_CORRIDOR_QUADS));
  const gridStep = resolution * stride;
  const gridSteps = Math.max(1, Math.floor(span / gridStep + 1e-9));
  // ⚠️ #543: near the rider each grid step is divided into about
  // CORRIDOR_STEP_METRES pieces; beyond CORRIDOR_DENSE_AHEAD_METRES it is
  // not. Every point is interpolated (#323) whatever the step, so landing on
  // a grid entry bought nothing; what the grid step cost was a joint every ten
  // metres. @see CORRIDOR_DENSE_AHEAD_METRES for why not the whole corridor.
  const denseGridSteps = Math.min(
    gridSteps,
    Math.ceil((behind + CORRIDOR_DENSE_AHEAD_METRES) / gridStep - 1e-9),
  );
  const coarseGridSteps = gridSteps - denseGridSteps;
  const pieces =
    options.unsmoothed === true
      ? 1
      : Math.max(
          1,
          Math.min(
            Math.round(gridStep / CORRIDOR_STEP_METRES),
            Math.floor((MAXIMUM_CORRIDOR_QUADS - coarseGridSteps) / Math.max(1, denseGridSteps)),
          ),
        );
  const smoothing = options.unsmoothed === true ? 0 : BEND_SMOOTHING_METRES;
  // #4982: where the road winds, its points at whole grid steps of the route.
  const wholeStep = Math.round((atDistance - behind) / gridStep);
  const winds =
    smoothing > 0 &&
    options.slides !== true &&
    windsAlong(profile, origin, wholeStep, gridStep, gridSteps);
  const start = winds ? wholeStep * gridStep : atDistance - behind;
  const layout: RibbonLayout = { start, gridStep, pieces, denseGridSteps };
  const { centre, drawn, normals, retraced, steadied } = laidPoints(
    profile,
    origin,
    atDistance,
    layout,
    gridSteps,
    smoothing,
  );
  // #4989: and where they would be had they slid, for the riders laid across them.
  const slid =
    winds && options.ridden === true
      ? laidPoints(
          profile,
          origin,
          atDistance,
          { ...layout, start: atDistance - behind },
          gridSteps,
          smoothing,
        )
      : undefined;
  const surfaceVertices = centre.length * ROAD_COLUMNS;
  // Fixed for a given corridor configuration, and that is what makes the road's
  // buffer a constant size — see `markSlotCount`.
  const slots = markSlotCount(gridSteps * gridStep);
  const vertices = new Float32Array((surfaceVertices + slots * 4) * 3);
  const colours = new Float32Array(vertices.length);
  const surface = roadToTheTurn(normals, retraced);

  const unpainted = options.unpainted ?? NO_UNPAINTED;
  writeSurface(profile, drawn, surface.normals, vertices, colours, unpainted);
  writeCentreLine(profile, drawn, normals, {
    unpainted,
    atDistance,
    behind: winds ? atDistance - start : behind,
    layout,
    steadied,
    firstVertex: surfaceVertices,
    slots,
    vertices,
    colours,
    retraced,
  });

  return {
    centre: drawn,
    ...(drawn === centre ? {} : { unmoved: centre }),
    normals,
    vertices,
    colours,
    indices: withoutRetraced(roadIndices(centre.length, slots, surfaceVertices), surface.retraced),
    quadCount: centre.length - 1,
    retraced,
    ...(steadied ? { steadied: true as const } : {}),
    ...(winds ? { offView: start - (atDistance - behind) } : {}),
    ...(slid === undefined ? {} : { ridden: asRidden(slid) }),
    riderPastPoint: behind - Math.floor((behind * pieces) / gridStep + 1e-9) * (gridStep / pieces),
  };
}

/** A corridor's points from one start, before any road is laid on them. @see laidPoints */
interface LaidPoints {
  /** Where they are in plan. */
  readonly centre: readonly CorridorPoint[];
  /** The points the road and the ground are drawn on: {@link centre}'s own, but where one was moved (#3061). */
  readonly drawn: readonly CorridorPoint[];
  readonly normals: Float64Array;
  readonly retraced: Uint8Array;
  /** @see RoadCorridor.steadied */
  readonly steadied: boolean;
}

/** The rows of the turning points {@link retracedRows} found (#3254), in the order found. */
interface TurnRows {
  readonly near: number[];
  /** Those found only from points further than half a road and a bit from the other pass — #4605. */
  readonly wide: number[];
}

/** The points of `layout`, as a corridor round a rider at `atDistance` draws them. */
function laidPoints(
  profile: RouteProfile,
  origin: CorridorOrigin,
  atDistance: number,
  { start, gridStep, pieces, denseGridSteps }: RibbonLayout,
  gridSteps: number,
  smoothing: number,
): LaidPoints {
  let centre: CorridorPoint[] = [];
  for (let point = 0; point <= denseGridSteps * pieces; point += 1) {
    centre.push(pointAt(profile, origin, start + (point * gridStep) / pieces, smoothing));
  }
  for (let grid = denseGridSteps + 1; grid <= gridSteps; grid += 1) {
    centre.push(pointAt(profile, origin, start + grid * gridStep, smoothing));
  }
  let normals = ribbonNormals(centre, gridStep / pieces);
  const partners: TurnPartners = {
    along: new Float64Array(centre.length),
    across: new Float64Array(centre.length),
    x: new Float64Array(centre.length),
    y: new Float64Array(centre.length),
    z: new Float64Array(centre.length),
  };
  const reference = atDistance + RETRACE_LOOK_AHEAD_METRES;
  const turning: TurnRows = { near: [], wide: [] };
  // The control's heights are the route's own, so its legs are not level.
  const route = smoothing > 0 ? profile : undefined;
  let retraced = retracedRows(centre, normals, reference, partners, turning, route);
  // #3254: where the road turns back, its points at whole steps from the tip.
  // Not on the unsmoothed control, the one road drawn with no smoothing.
  const steadied =
    smoothing > 0
      ? steadiedAtTurns(
          profile,
          origin,
          centre,
          turning,
          gridStep / pieces,
          smoothing,
          denseGridSteps * pieces + 1,
          gridStep,
        )
      : undefined;
  if (steadied !== undefined) {
    centre = steadied.centre;
    normals = ribbonNormals(centre, gridStep / pieces);
    retraced = retracedRows(centre, normals, reference, partners, undefined, route);
  }
  // #3061: the points the road and the ground are drawn on. #4594: laid
  // across the route's own normals, not the moved points'. @see corridorNormals
  const drawn = towardTheRidersPass(centre, retraced, partners, atDistance, route);
  return { centre, drawn, normals, retraced, steadied: steadied?.runsAlong === true };
}

/** {@link LaidPoints} as {@link RoadCorridor.ridden} carries them. */
function asRidden({ centre, drawn }: LaidPoints): RiddenRoad {
  return { centre: drawn, ...(drawn === centre ? {} : { unmoved: centre }) };
}

/**
 * How far a corridor's road must turn, right and left added together, for its
 * points to stand at whole grid steps of the route rather than slide along it
 * with the rider: **270°** — #4982. One hairpin or turnaround is 180° and a
 * corner less, so it takes a road that winds. @see windsAlong
 */
const WINDING_TURN_RADIANS = (3 * Math.PI) / 2;

/** {@link windsAlong}'s last answer about each route, and what it was asked. */
const lastWinding = new WeakMap<
  RouteProfile,
  { step: number; gridStep: number; gridSteps: number; latitude: number; winds: boolean }
>();

/**
 * Whether the drawn road from grid step `first` on for `gridSteps` more turns
 * further than {@link WINDING_TURN_RADIANS} — #4982.
 *
 * ⚠️ **What stops the ground rising and falling beside a tight winding road.**
 * A row of ground is a cross-section at a corridor point (`landform.ts`), out
 * to 420 m. Where the road winds, the rows of one bend lie over the next, and
 * which of them reach it, and what is sunk under its road (#4970), goes by
 * where along the bend each row stands. The points slid with the rider, so it
 * came out otherwise every metre: on `windingRoute(1_500, 60, 160)` climbing at
 * 10 %, a point ahead read 6.4, 0.3, 3.7 and 3.3 m on four frames running, and
 * on film the hill across the road jumped. Standing still on the route, the
 * points give one ground until the rider has gone a whole grid step, and only
 * then lose a step behind and gain one ahead. `ground-stands-still.test.ts`.
 *
 * ⚠️ **Only the points stand still, not the world** (#323): the rider and the
 * camera are placed between them as ever. The corridor starts and ends within
 * half a grid step of where it otherwise would, with as many points.
 *
 * ⚠️ **On such a road alone.** On any other the rows cross few others, and its
 * road and ground are as they were. ⚠️ **But a noisy recorded track can count
 * as winding**: every turn is added up, left and right, and so is the wander
 * of the recording. On a straight road with each 10 m point put off at random,
 * the points stood still in none of 703 frames at 1 m of it, 140 of 729 at 2 m
 * and 772 of 774 at 3 m (#4987's review). A recorder's error is smoother from
 * one point to the next than that. It does such a road no harm.
 *
 * ⚠️ **In a group ride, a Delivery round and a lap race too** (#4989). A rider
 * there is laid across the piece of road under them, and would turn by up to
 * 8° at once on a 14 m bend as one piece gave way to the next, so they are
 * laid across points that still slide, as they were (@see riddenRoad).
 *
 * A function of the route and the step, asked once a step and not once a frame.
 */
function windsAlong(
  profile: RouteProfile,
  origin: CorridorOrigin,
  first: number,
  gridStep: number,
  gridSteps: number,
): boolean {
  const last = lastWinding.get(profile);
  if (
    last !== undefined &&
    last.step === first &&
    last.gridStep === gridStep &&
    last.gridSteps === gridSteps &&
    last.latitude === origin.latitude
  ) {
    return last.winds;
  }
  let turned = 0;
  let headingX = 0;
  let headingZ = 0;
  let from: { readonly x: number; readonly z: number } | undefined;
  for (let step = first; step <= first + gridSteps; step += 1) {
    const at = distanceOnRoute(profile, step * gridStep);
    const to = drawnGroundPosition(profile, origin, at, BEND_SMOOTHING_METRES);
    const dx = to.x - (from ?? to).x;
    const dz = to.z - (from ?? to).z;
    from = to;
    // Before a start and past a finish every point is one place.
    if (dx === 0 && dz === 0) continue;
    if (headingX !== 0 || headingZ !== 0) {
      turned += Math.abs(Math.atan2(headingX * dz - headingZ * dx, headingX * dx + headingZ * dz));
    }
    headingX = dx;
    headingZ = dz;
  }
  const winds = turned > WINDING_TURN_RADIANS;
  lastWinding.set(profile, {
    step: first,
    gridStep,
    gridSteps,
    latitude: origin.latitude,
    winds,
  });
  return winds;
}

/**
 * The normals the road's surface is laid across, and the points whose road is
 * not drawn — #1996: {@link ribbonNormals}' and {@link RoadCorridor.retraced},
 * but where the pass that turns back is the one drawn, its road reaches the
 * turning point, laid across that pass's own normal there. The turning point
 * carries the arriving pass's normal, and without it the drawn road stopped
 * up to half a metre short of the turn, with the rider past its end.
 * Unchanged, and not copied, where no such turn is in the corridor.
 */
function roadToTheTurn(
  normals: Float64Array,
  retraced: Uint8Array,
): { readonly normals: Float64Array; readonly retraced: Uint8Array } {
  let surface: { normals: Float64Array; retraced: Uint8Array } | undefined;
  for (let row = 0; row + 1 < retraced.length; row += 1) {
    if (retraced[row] !== 1 || retraced[row + 1] !== 0) continue;
    const dot =
      (normals[row * 2] as number) * (normals[row * 2 + 2] as number) +
      (normals[row * 2 + 1] as number) * (normals[row * 2 + 3] as number);
    if (!(dot < 0)) continue;
    surface ??= { normals: normals.slice(), retraced: retraced.slice() };
    surface.normals[row * 2] = normals[row * 2 + 2] as number;
    surface.normals[row * 2 + 1] = normals[row * 2 + 3] as number;
    surface.retraced[row] = 0;
  }
  return surface ?? { normals, retraced };
}

/**
 * The road's index list with every quad that touches a point of
 * {@link RoadCorridor.retraced} folded to nothing — #1996. The list itself
 * where no point is: the borrowed one, untouched.
 *
 * ⚠️ **A fresh list, not the borrowed one written over**: that one is shared by
 * every corridor of this shape (`roadIndices`). Only a frame that holds two
 * passes of one road pays for it.
 */
function withoutRetraced(indices: Uint32Array, retraced: Uint8Array): Uint32Array {
  if (!retraced.includes(1)) return indices;
  const out = indices.slice();
  const segments = Math.max(0, retraced.length - 1);
  for (let lane = 0; lane < ROAD_COLUMNS / 2; lane += 1) {
    for (let segment = 0; segment < segments; segment += 1) {
      if (retraced[segment] === 0 && retraced[segment + 1] === 0) continue;
      const at = (lane * segments + segment) * 6;
      out.fill(out[at] as number, at, at + 6);
    }
  }
  return out;
}

/**
 * The surface tint for a gradient, as a packed `0xRRGGBB`.
 *
 * Pure, total and **clamped**: `RouteProfile.grades` is computed from a file the
 * rider supplied, and a corrupt one can carry any finite number at all. A
 * gradient of 400 % is not a hill, and the honest thing for a renderer to do
 * with one is to draw the steepest road it knows how to draw rather than to
 * refuse the frame — the import path is where a file is judged, and
 * `world.ts` clamps its own inputs for the same reason and says so.
 *
 * Uphill darkens and downhill lightens. Which way round is arbitrary; that they
 * differ in **luminance** rather than only in hue is not, and
 * {@link MINIMUM_TINT_CONTRAST_RATIO} is where that is stated and asserted.
 */
export function roadTint(gradePercent: number): number {
  // ⚠️ Not clamped here, and that is deliberate rather than an omission:
  // {@link mix} clamps its own blend, so a second clamp on this line is a
  // branch no test can ever take — and a guard that cannot fail is a guard
  // nobody can tell has stopped working. Removing `mix`'s clamp is what turns
  // the 400 % case red.
  const amount = Math.abs(gradePercent) / GRADIENT_TINT_FULL_SCALE_PERCENT;
  return gradePercent >= 0
    ? mix(ROAD_COLOUR, ROAD_COLOUR_STEEPEST_CLIMB, amount)
    : mix(ROAD_COLOUR, ROAD_COLOUR_STEEPEST_DESCENT, amount);
}

/**
 * How many centre-line marks a corridor of `spanMetres` has room for.
 *
 * ⚠️ **It depends on the corridor's length and on nothing else — in particular
 * not on where the rider is** — and that is #240's NFR-3 rather than a tidiness
 * preference. The renderer grows its buffers and never shrinks them, so a mark
 * count that rose and fell by one as the rider crossed each period would
 * reallocate the vertex buffer on the frame it rose, thirty times a second
 * forever. A mark that falls outside the corridor is emitted as a zero-area
 * quad instead, which costs four vertices and rasterises nothing.
 *
 * The `+ 2` covers the two partial marks a corridor's ends can cut: one whose
 * start is before the corridor begins, and one whose start is inside it but
 * whose end is not.
 */
function markSlotCount(spanMetres: number): number {
  return Math.floor(Math.max(0, spanMetres) / CENTRE_LINE_PERIOD_METRES) + 2;
}

/**
 * The outward normal at each centreline point, as `x, z` pairs.
 *
 * The normal at each point is taken from the segment it starts, and the last
 * point reuses the previous normal — so a corridor is never degenerate at its
 * far end, which is where a naive `points[i + 1] - points[i]` walks off the
 * array and produces `NaN` vertices. `NaN` in a vertex buffer does not throw; it
 * silently removes the triangle, which is the kind of rendering bug that gets
 * diagnosed as "the road flickers".
 *
 * ⚠️ **Exported since #458, and the export is the whole of the no-crack
 * guarantee.** `landform.ts` builds the ground beside the road from the SAME
 * centreline and these SAME normals, so its innermost column lands on the
 * road's outermost one to the bit — at distance 0, across a loop's wrap and
 * everywhere between — rather than on a second calculation that agrees with
 * this one to a tolerance. #440 is what a second calculation cost.
 *
 * ⚠️ **The row where the dense points meet the coarse ones shares the turn
 * between its two quads — #4789.** `stepMetres` is how far apart the dense
 * points are (about {@link CORRIDOR_STEP_METRES}); nought, the default, is a
 * line of evenly spaced points, which has no such row. A segment's heading is
 * the road's at its middle: one metre on from the point it starts at among the
 * dense points, five among the coarse. So on a bend the last dense row and the
 * first coarse one, two metres apart, stood six metres of bend apart, and
 * `landform.ts` §`foldReach` read a bend three times as tight and stopped its
 * inside there: 12 m out rather than 36 on a 40 m hairpin. That row is
 * {@link CORRIDOR_DENSE_AHEAD_METRES} and a grid step ahead of the rider and
 * goes with them, so the ground opened and closed again under whatever stood
 * there, and a wall, a post or a house blinked. Now the two quads turn 1.33
 * times as far as the road does each, and the inside reaches 27 m: 0.67 of
 * the bend's radius.
 *
 * ⚠️ **Not a cure on a tighter bend, for a tree or anything else** — #4841.
 * On `windingRoute(1_500, 60, 200)`, whose bends are about 17 m in radius, an
 * item still loses its ground for 1 to 5 m of riding 67 times, 12 items between
 * them, and 6 of those for one frame: three conifers, two shrubs and a post, 13
 * to 16 m from the road and 156 to 160 m ahead, so past the 0.6 of the radius
 * `scatter.ts` §`BEND_INNER_SHARE` holds an item within on the bend itself. 42
 * of the 67 are for 3 m at a time, under the coarse rows further on: ten metres
 * of road turns over a third of a right angle there. Tried: this turn spread
 * back over the last 3 to 20 dense rows, on every bend or only on those under
 * 30 m. The 6 became 1 to 4, some of them other items, the 67 no fewer than 60,
 * and on winding roads of three other shapes about as many blinked as before.
 *
 * ⚠️ **Nor are denser rows further ahead one, on such bends alone** — #4863,
 * measured and not built. Times an item was gone over no ground, on that road,
 * on `windingRoute(1_500, 45, 160)` (about 14 m) and on `windingRoute(1_500)`
 * (28 m), and the most triangles of ground and road a frame of the first had:
 *
 * | Coarse rows | 17 m | 14 m | 28 m | Triangles |
 * | --- | --- | --- | --- | --- |
 * | 10 m apart, as now | 67 | 174 | 1 | 7 330 |
 * | 5 m on bends under 25 m | 44 | 196 | 1 | 7 546 |
 * | 2 m on bends under 25 m | 104 | 322 | 1 | 8 194 |
 * | 5 m everywhere | 52 | 115 | 0 | 8 626 |
 * | 2 m everywhere | 0 | 179 | 23 | 12 514 |
 *
 * Wherever the spacing changes on a bend is one more row like this one. 59 of
 * the 174 were one conifer beside the finish, planted deeper inside the bend
 * than its ground reaches, which #4882 cured (`scatter.ts` §`curvatureAt`).
 *
 * ⚠️ That row alone. Turning every coarse row to match the dense ones reaches
 * the bend's whole 36 m, and was tried: it moves the corridor's last rows too,
 * and with them the ground `turnaround-sheets.test.ts` holds coming up to a
 * turnaround. And only on a bend, a joint of under 90°: where the road turns
 * back on itself those rules lay the ground, and one point of that file's
 * views had none under it.
 */
export function ribbonNormals(centre: readonly CorridorPoint[], stepMetres = 0): Float64Array {
  const normals = new Float64Array(centre.length * 2);
  let normalX = 1;
  let normalZ = 0;
  /** The first point whose normal came from a real segment, not the default. */
  let firstReal = -1;
  /** The last real segment's heading, unit length. */
  let headingX = 0;
  let headingZ = 0;
  for (let index = 0; index < centre.length; index += 1) {
    const here = centre[index] as CorridorPoint;
    const next = centre[index + 1];
    if (next !== undefined) {
      const dx = next.x - here.x;
      const dz = next.z - here.z;
      const length = Math.hypot(dx, dz);
      if (length > 0) {
        // #1996: where the road DOUBLES BACK — an out-and-back's turning
        // point, whose next segment runs back along the last — the point
        // keeps the normal of the road arriving at it. Its own segment's faces
        // the other way, and the quad from the point before was a bow tie
        // across the road. No bend of the drawn road turns this far in one
        // joint (`MAXIMUM_CORRIDOR_JOINT_DEGREES`); only a reversal does.
        const reverses =
          firstReal !== -1 && (dx * headingX + dz * headingZ) / length < REVERSAL_COSINE;
        const beforeX = headingX;
        const beforeZ = headingZ;
        headingX = dx / length;
        headingZ = dz / length;
        if (!reverses) {
          // Perpendicular in the ground plane. Height is deliberately not part
          // of the normal: a road on a 10% climb is still flat across its
          // width, and banking it would put the rider's wheels off the surface.
          normalX = -headingZ;
          normalZ = headingX;
          const back = index > 0 ? here.along - (centre[index - 1] as CorridorPoint).along : 0;
          const gap = next.along - here.along;
          const bends = beforeX * headingX + beforeZ * headingZ > 0;
          if (bends && stepMetres > 0 && gap > stepMetres * 1.5) {
            // #4789: how far on from here, in metres, the two quads either
            // side of this row turn through as much road for their lengths as
            // each other, and the heading there, between the middles of the
            // two segments. Between two as long as each other that is this
            // segment's own, so the coarse rows past the first are unmoved.
            const on = (back * gap) / (back + gap);
            const share = (on + back / 2) / ((back + gap) / 2);
            const x = beforeX + (headingX - beforeX) * share;
            const z = beforeZ + (headingZ - beforeZ) * share;
            const size = Math.hypot(x, z);
            normalX = -z / size;
            normalZ = x / size;
          }
        }
        if (firstReal === -1) {
          firstReal = index;
        }
      }
    }
    normals[index * 2] = normalX;
    normals[index * 2 + 1] = normalZ;
  }
  // #440: carry the first real cross-section BACK over the points before it.
  // Those are the points a point-to-point route clamps onto its start when the
  // corridor reaches behind distance 0 — all in one place — and with the
  // default normal they made a quad between an east-west cross-section and the
  // road's real one: a wedge of road at the start of every such route, drawn
  // at whatever angle the road happened to leave at. Behind the start of a
  // point-to-point route there is deliberately NOTHING, and these quads now
  // have zero area.
  for (let index = 0; index < firstReal; index += 1) {
    normals[index * 2] = normals[firstReal * 2] as number;
    normals[index * 2 + 1] = normals[firstReal * 2 + 1] as number;
  }
  return normals;
}

/**
 * The normals a corridor's road, ground and water are laid across — #4594:
 * {@link ribbonNormals} of the points BEFORE {@link towardTheRidersPass}
 * moved any ({@link RoadCorridor.unmoved}), at the points as drawn. The
 * road's own array ({@link RoadCorridor.normals}) where it carries one.
 *
 * ⚠️ **Why not the moved points' own normals.** Coming up to a turnaround
 * after the frame has changed pass, the far pass's points are moved onto the
 * rider's pass all the way from {@link TURN_TIP_METRES} past the turn, and by
 * less nearer it, so the drawn road leaves the tip a lane over and bends back
 * onto the way out within those few metres: a hook. Laid across the hook's
 * own normals, the ground read it as a bend the other way (`landform.ts`
 * §`foldReach`) and folded that bend's inside — the OUTSIDE of the U-turn,
 * which is all the ground past the turn — in to 3 or 4 m, and §`tapered`
 * carried that out 2 m a metre along both passes. Measured on
 * `turnaround-ground-ahead.test.ts`' view, 150 m ahead at 16 : 10: from the
 * pass change until the rider reached the turn, nothing under 2 755 of its
 * 2 788 points on `outAndBackRoute({ offset: 1 })`, and 408 on
 * `reversalRoute(172)` 4 m before the turn. The horizon ring, drawn first and
 * writing no depth, stood in the hole as a wall, and the hole's edge moved
 * with the share of the move from frame to frame. The
 * move shifts a point towards its nearest point of the rider's pass: on a
 * parallel return that is along its route normal, so the route's
 * cross-sections still meet the drawn road square and fan round the turn as
 * they did before the change; at a one-point turn it is off that normal by
 * the angle between the passes (8° at 172°, 15° at 165°), which is square
 * enough, as long as the move does not step sideways between neighbouring
 * rows (@see TURN_MOVE_SLOPE).
 *
 * Every builder of a cross-section beside the drawn road takes them from here,
 * so the ground's first column is still the road's edge to the bit.
 */
export function corridorNormals(
  corridor: Pick<RoadCorridor, 'centre' | 'unmoved' | 'normals'>,
): Float64Array {
  return corridor.normals ?? ribbonNormals(corridor.unmoved ?? corridor.centre);
}

/**
 * The cosine of the turn in one joint past which {@link ribbonNormals} reads
 * the road as doubling back rather than bending — #1996: **150°**. A bend of
 * the drawn road turns under `MAXIMUM_CORRIDOR_JOINT_DEGREES` a joint.
 */
const REVERSAL_COSINE = Math.cos((150 * Math.PI) / 180);

/**
 * How near another pass of the road a corridor point must lie to be ON it, in
 * metres: **7**, a road's width — #1996, #3140. A pass whose carriageway
 * overlaps the other's is the same road ridden again, and drawing both put
 * two roads and two grounds in one place. @see retracedRows
 *
 * ⚠️ **Why not #1996's half a road.** That took a pass as the same road only
 * where its centreline ran inside the other's carriageway. A recorded way
 * back along the other side of the road is further over than that: 4 to 6 m
 * on `turnaround-coast.test.ts`' coast turnaround, where both were drawn —
 * two roads side by side, the owner's "road twice its width" of 2026-11-24 —
 * each at its own recorded height, so the way back's road and ground stood
 * up to 3.7 m over the line from the chase camera to the rider 200 m before
 * the turn: the owner's "camera low and far behind, only the helmet showing".
 * Two roads further apart than this overlap nowhere, and are two roads.
 */
export const RETRACE_OVERLAP_METRES = ROAD_WIDTH_METRES;

/**
 * How far apart in height two passes further apart than half a road may be
 * and still be one road, in metres: **5** — #3140, #3127's review. Within
 * half a road a pass is the same road at any height (#1996): its centreline
 * is on the other's carriageway. Between half a road and
 * {@link RETRACE_OVERLAP_METRES} it may be another road beside it: the legs of
 * a tight switchback, one above the other. Recorded passes of one road
 * disagree by less within the reach a corridor holds both: the coast
 * turnaround's way back, 4 and 5 m over, by at most 4.4 m in the 200 m before
 * the turn that its corridor holds it; a switchback 5 m across climbing 6 %
 * differs by more than this 42 m of road from its apex. Not a measured optimum.
 */
export const RETRACE_HEIGHT_METRES = 5;

/**
 * How much further apart along the road than across it two points must be to
 * be two passes rather than one: **2** — #1996. @see retracedRows
 *
 * ⚠️ **What tells a retrace from a bend.** Two points of one stretch of road
 * are as far apart along it as across it on a straight, and no more than π/2
 * times as far on a bend until it has turned through 217°, which a road
 * cannot do within {@link RETRACE_OVERLAP_METRES} of itself; the two passes of
 * an out-and-back are metres apart across and tens or hundreds along.
 */
export const RETRACE_RATIO = 2;

/**
 * And how nearly the two must run the same way or opposite ways: within
 * **30°** — #1996, the cosine. The legs of a sharp corner meet at its apex at
 * the corner's own angle; a road ridden again lies along itself.
 */
export const RETRACE_HEADING_COSINE = Math.cos(Math.PI / 6);

/**
 * How far apart in plan the middles of two legs of one road are when neither
 * is over the other, in metres: **8** — #4986. A road's width, the verge
 * beside one of them (`landform.ts` §`VERGE_METRES`, 0.6 m) and a little.
 */
export const LEGS_CLEAR_METRES = 8;

/**
 * How far apart in height a leg of the road and the one it turned back from
 * are when one stands over the other, in metres: **0.05** — #4986. Under that
 * a turnaround's way back leaves its way out as it did, tapered off it (@see
 * towardTheRidersPass). At 0.25 the way back of a turn of 160°
 * climbing at 3 % lay 0.19 m over the ridden road.
 */
const STANDS_OVER_METRES = 0.05;

/**
 * How much road two legs more than {@link RETRACE_HEIGHT_METRES} apart in
 * height may take to be clear of each other, in metres: **20** — #4986. Longer
 * than that they run beside each other, as a tight switchback's do, and are
 * two roads (#3140).
 */
const LEGS_PART_METRES = 20;

/**
 * Or in how much road they would be clear of each other at the rate they part,
 * in metres: **130** — #4997. The legs of a turn of 168° take 38 m to be clear,
 * of 172° 57 m and of 176° 115 m, and on a climb of 10 % they are 5 m apart in
 * height after 25 m: for the road between, the later leg was drawn up to 21 m
 * over the one being ridden. A stacked switchback's legs run beside each other
 * and do not part at all, so they are two roads still (#3140).
 *
 * ⚠️ The rate and not where they are clear: a corridor holds 60 m of road
 * behind the rider, and the leg being ridden ends there beside one that goes on.
 */
const LEGS_PARTING_METRES = 130;

/**
 * How much further than {@link LEGS_CLEAR_METRES} such a leg is not drawn, in
 * metres along it: **10** — #4986, over which `landform.ts` lets its ground in
 * (§`UNDER_RAMP_METRES`).
 */
export const LEG_GROUND_METRES = 10;

/** Below this much road between them two points are never two passes, in metres: 5 cm. */
const RETRACE_SLACK_METRES = 0.05;

/**
 * The side of the cells {@link retracedRows} files a corridor's stretches
 * under, in metres: **8**, a stretch or two of road and its `reach` — #1688.
 * Any side gives the same answer; this one only decides how many stretches a
 * point is tested against.
 */
const RETRACE_CELL_METRES = 8;

/** No stretch near a point, for {@link retracedRows}. */
const NO_STRETCHES: readonly number[] = [];

/** The cell a coordinate falls in, for {@link retracedRows}. */
function retraceCell(metres: number): number {
  return Math.floor(metres / RETRACE_CELL_METRES);
}

/**
 * One number for a cell, for {@link retracedRows}. Two cells share one only
 * past 4 000 km from the projection's origin, and a stretch filed under the
 * other is then turned away by its box.
 */
function retraceKey(cellX: number, cellZ: number): number {
  return cellX * 1_000_003 + cellZ;
}

/**
 * Which of a corridor's points lie on a stretch of road the corridor ALSO
 * draws nearer where the camera looks, one byte a point, 1 where one does — #1996.
 *
 * ⚠️ **What stops an out-and-back drawing its road twice.** On the stretch an
 * out-and-back shares, a corridor that holds the turning point holds both
 * passes of the same road: two ribbons in one place with their own lane lines
 * (which z-fight in motion), and two grounds beside them at the heights each
 * pass's own route distance invents, piercing each other. So of every two
 * points that are the same place — within {@link RETRACE_OVERLAP_METRES}
 * across, more than {@link RETRACE_RATIO} times that apart along the drawn
 * road, and running along each other ({@link RETRACE_HEADING_COSINE}) — the
 * one further along the road from `reference` is not drawn, by the road
 * (`roadIndices`) or by the ground (`landform.ts` §`terrainCorridor`).
 *
 * ⚠️ **`reference` is where the camera looks, not where the rider is**:
 * {@link RETRACE_LOOK_AHEAD_METRES} up the road. Coming up to the turning point the
 * camera turns to look back down the way the rider will return while the
 * rider is still on the way out, and with the way out drawn it saw past the
 * corridor's 60 m behind the rider into ground that was not there. So the
 * frame changes pass when the camera's target rounds the turn. The road under
 * the rider is then the other pass's, in the same place — or, for a return
 * recorded a lane over, as far over as that, which {@link roadCorridor} lays
 * back along the rider's pass for those 25 m (#3061, @see
 * towardTheRidersPass). Across a turning point the choice is made for the
 * pass as a whole, not point by point (@see the loop below), and that holds
 * where the smoothed road rounds the turn too widely for any one joint to
 * face back (@see tipBetween).
 *
 * Every point is still in {@link RoadCorridor.centre}, at the route distance
 * it was built for, so what is placed on the road — the riders, the camera,
 * the scenery's window — is where it was.
 *
 * `partners`, when given, is filled with each point's nearest point of
 * another pass, out to {@link TURN_MOVE_REACH_METRES} (#3061), and `turning`
 * is given the rows of the turning points it found (#3254).
 *
 * ⚠️ Nothing at all unless the corridor turns through more than 120°, which
 * a road must to come back along itself. Past that, a point is tested only
 * against the stretches filed under its own {@link RETRACE_CELL_METRES} cell
 * (#1688), not all of them: every point against every stretch, about 18 000
 * pairs at the usual 135 points, was most of the nightly coverage run's time
 * in every hairpin test.
 *
 * `profile`, when given, is the route, whose sharp corners' legs are both drawn
 * (#4986, @see legsBothDrawn).
 *
 * Exported for `terrain.test.ts` §"the stretches a corridor point is tested
 * against", which holds that a point at infinity ends it; the product's one
 * caller is {@link roadCorridor}, in this module.
 */
export function retracedRows(
  centre: readonly CorridorPoint[],
  normals: Float64Array,
  reference: number,
  partners?: TurnPartners,
  turning?: TurnRows,
  profile?: RouteProfile,
): Uint8Array {
  const rows = centre.length;
  const retraced = new Uint8Array(rows);
  partners?.along.fill(Number.NaN);
  // How far along the drawn road each point is, in plan: on a turning point
  // the route distance runs on while the smoothed road all but stops.
  const arc = new Float64Array(rows);
  let turned = 0;
  let least = 0;
  let most = 0;
  let lastX = 0;
  let lastZ = 0;
  for (let row = 1; row < rows; row += 1) {
    const from = centre[row - 1] as CorridorPoint;
    const to = centre[row] as CorridorPoint;
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const length = Math.hypot(dx, dz);
    arc[row] = (arc[row - 1] as number) + length;
    if (!(length > 0)) continue;
    if (lastX !== 0 || lastZ !== 0) {
      turned += Math.atan2(lastX * dz - lastZ * dx, lastX * dx + lastZ * dz);
      least = Math.min(least, turned);
      most = Math.max(most, turned);
    }
    lastX = dx / length;
    lastZ = dz / length;
  }
  if (!(most - least > RETRACE_TURN_RADIANS)) return retraced;
  // The corridor's turning points: a point whose normal and the next one's
  // face apart (@see ribbonNormals), the first of the two.
  const turns: number[] = [];
  for (let row = 0; row + 1 < rows; row += 1) {
    const dot =
      (normals[row * 2] as number) * (normals[row * 2 + 2] as number) +
      (normals[row * 2 + 1] as number) * (normals[row * 2 + 3] as number);
    if (dot < 0) turns.push(row);
  }
  // Where the road turns back round a bend too wide for any one joint to
  // face back, as the smoothed road rounds a turn made at one recorded
  // point (@see tipBetween), found as they are needed — #3061.
  const tips: number[] = [];
  // And the turns found only from points further than `reach` from the other
  // pass — #4605: a way back 9.5 m to 11.5 m over is moved towards the rider's
  // pass near the turn, and is never near enough anywhere for a tip above.
  const wideTips: number[] = [];
  // #4986: the points not drawn of a leg at another height than the one it
  // turned back from, each with which way along the road is away from the turn,
  // and where the turn is if the rider is on that leg still, or not a number.
  const legs: number[] = [];
  // And how near another pass of any height each point is, up to where the two are clear.
  const beside = new Float64Array(rows).fill(Number.POSITIVE_INFINITY);
  const rider = reference - RETRACE_LOOK_AHEAD_METRES;
  const reach = RETRACE_OVERLAP_METRES;
  // #3061: as far as a point's other pass is looked for, which is further
  // than one is ON it, where that pass is wanted (@see TurnPartners).
  const search = partners === undefined ? reach : TURN_MOVE_REACH_METRES;
  // Each stretch's box in plan, widened by `reach`, filed under every
  // {@link RETRACE_CELL_METRES} cell it overlaps, in stretch order (#1688). A
  // point is within `reach` only of a stretch whose box holds it, and every
  // such stretch is filed under the point's own cell, so the loop below meets
  // the same stretches in the same order as one over all of them did. A box
  // that is not finite is filed nowhere: no point is within `reach` of its
  // stretch (`across` is not a number), and its cells would never end.
  const left = new Float64Array(rows);
  const right = new Float64Array(rows);
  const back = new Float64Array(rows);
  const front = new Float64Array(rows);
  const cells = new Map<number, number[]>();
  for (let segment = 0; segment + 1 < rows; segment += 1) {
    const from = centre[segment] as CorridorPoint;
    const to = centre[segment + 1] as CorridorPoint;
    const minX = Math.min(from.x, to.x) - search;
    const maxX = Math.max(from.x, to.x) + search;
    const minZ = Math.min(from.z, to.z) - search;
    const maxZ = Math.max(from.z, to.z) + search;
    left[segment] = minX;
    right[segment] = maxX;
    back[segment] = minZ;
    front[segment] = maxZ;
    if (!Number.isFinite(minX + maxX + minZ + maxZ)) continue;
    for (let cellX = retraceCell(minX); cellX <= retraceCell(maxX); cellX += 1) {
      for (let cellZ = retraceCell(minZ); cellZ <= retraceCell(maxZ); cellZ += 1) {
        const key = retraceKey(cellX, cellZ);
        const filed = cells.get(key);
        if (filed === undefined) cells.set(key, [segment]);
        else filed.push(segment);
      }
    }
  }
  for (let row = 0; row < rows; row += 1) {
    const point = centre[row] as CorridorPoint;
    const pointX = point.x;
    const pointZ = point.z;
    const own = Math.abs(point.along - reference);
    // This point's heading, from the stretch it starts (or ends, at the last).
    const ahead = centre[Math.min(rows - 1, row + 1)] as CorridorPoint;
    const behind = centre[row + 1 < rows ? row : Math.max(0, row - 1)] as CorridorPoint;
    const headingX = ahead.x - behind.x;
    const headingZ = ahead.z - behind.z;
    const heading = Math.hypot(headingX, headingZ);
    let nearest = Number.POSITIVE_INFINITY;
    let nearestAlong = 0;
    let nearestSegment = 0;
    let nearestX = 0;
    let nearestY = 0;
    let nearestZ = 0;
    let nearestOpposite = false;
    const near = cells.get(retraceKey(retraceCell(pointX), retraceCell(pointZ))) ?? NO_STRETCHES;
    for (const segment of near) {
      if (
        pointX < (left[segment] as number) ||
        pointX > (right[segment] as number) ||
        pointZ < (back[segment] as number) ||
        pointZ > (front[segment] as number)
      ) {
        continue;
      }
      const from = centre[segment] as CorridorPoint;
      const to = centre[segment + 1] as CorridorPoint;
      const dx = to.x - from.x;
      const dz = to.z - from.z;
      const span = dx * dx + dz * dz;
      const t =
        span > 0
          ? Math.min(1, Math.max(0, ((point.x - from.x) * dx + (point.z - from.z) * dz) / span))
          : 0;
      const across = Math.hypot(point.x - (from.x + dx * t), point.z - (from.z + dz * t));
      if (!(across < search)) continue;
      const between = Math.abs(
        (arc[row] as number) -
          ((arc[segment] as number) +
            ((arc[segment + 1] as number) - (arc[segment] as number)) * t),
      );
      if (!(between > RETRACE_RATIO * across + RETRACE_SLACK_METRES)) continue;
      // A collapsed point or stretch has no heading to compare, and lies on
      // whatever the other pass does.
      const length = Math.sqrt(span);
      if (
        heading > 0 &&
        length > 0 &&
        !(Math.abs(headingX * dx + headingZ * dz) / (heading * length) > RETRACE_HEADING_COSINE)
      ) {
        continue;
      }
      beside[row] = Math.min(beside[row] as number, across);
      // #3140: beyond half a road, another road unless at one height with it.
      if (
        across >= ROAD_WIDTH_METRES / 2 &&
        Math.abs(point.y - (from.y + (to.y - from.y) * t)) > RETRACE_HEIGHT_METRES
      ) {
        continue;
      }
      // ⚠️ The NEAREST point of the other pass, not the first found: near the
      // turning point the two passes are about as far from the rider, and a
      // point of the other pass a few metres along from this one could be the
      // nearer of the two where the one beside it is not — which left runs of
      // two or three points of the pass the rider was on not drawn.
      if (across < nearest) {
        nearest = across;
        nearestAlong = from.along + (to.along - from.along) * t;
        nearestSegment = segment;
        nearestX = from.x + dx * t;
        nearestY = from.y + (to.y - from.y) * t;
        nearestZ = from.z + dz * t;
        nearestOpposite = headingX * dx + headingZ * dz < 0;
      }
    }
    if (partners !== undefined && nearest < search) {
      partners.along[row] = nearestAlong;
      partners.across[row] = nearest;
      partners.x[row] = nearestX;
      partners.y[row] = nearestY;
      partners.z[row] = nearestZ;
    }
    if (turning !== undefined && nearestOpposite && nearest >= reach && nearest < search) {
      tipBetween(
        centre,
        wideTips,
        Math.min(row, nearestSegment),
        Math.max(row, nearestSegment + 1),
      );
    }
    // #4986: a leg that stands over or under the one it turned back from is not
    // drawn past a road's width either, until its verge is clear of it too.
    const apart = nearestOpposite && Math.abs(point.y - nearestY) > STANDS_OVER_METRES;
    if (!(nearest < (apart ? LEGS_CLEAR_METRES : reach))) continue;
    // ⚠️ **Across a turning point, one pass or the other, as a whole.** Two
    // passes that meet at a turn are as far from `reference` as each other,
    // point for point, but for twice its distance from the turn — the same
    // for every pair — so a test made pair by pair is decided by rounding
    // where that is nought, or at any margin given it: both passes were not
    // drawn, by turns, a few points at a time. So where a turn lies between a
    // point and its nearest point of the other pass, the pass on the far side
    // of the turn from `reference` is the one not drawn.
    const low = Math.min(row, nearestSegment);
    const high = Math.max(row, nearestSegment + 1);
    const turn =
      turns.find((at) => at >= low && at < high) ??
      (nearestOpposite ? tipBetween(centre, tips, low, high) : undefined);
    if (turn !== undefined) {
      const turnAlong = (centre[turn] as CorridorPoint).along;
      if (profile !== undefined && legsBothDrawn(profile, turnAlong, reference)) continue;
      const beyond = reference > turnAlong;
      if (row > turn !== beyond) {
        // The leg the rider is still on: no further than the other lies along it.
        const ridden = beyond && turnAlong > rider;
        if (ridden && !(nearest < reach)) continue;
        retraced[row] = 1;
        if (apart) legs.push(row, row > turn ? 1 : -1, ridden ? turnAlong : Number.NaN);
      }
      continue;
    }
    if (!(nearest < reach)) continue;
    // Elsewhere — a later pass that joins or leaves the road rather than
    // turning back along it — the nearer `reference` is drawn; a tie, the
    // earlier along the road.
    const theirs = Math.abs(nearestAlong - reference);
    if (theirs < own || (theirs === own && nearestAlong < point.along)) retraced[row] = 1;
  }
  // #4986: and on until it is clear, whatever the two heights, and then for
  // {@link LEG_GROUND_METRES} more, so that its ground, let in over those before
  // its road is drawn, is clear of the other leg as well. One not clear in
  // {@link LEGS_PART_METRES}, and not parting from the other fast enough for
  // {@link LEGS_PARTING_METRES}, is another road beside this one, and is drawn.
  for (let leg = 0; leg < legs.length; leg += 3) {
    const away = legs[leg + 1] as number;
    const next = (legs[leg] as number) + away;
    const alongAt = (row: number): number => centre[row]?.along ?? Number.NaN;
    let clear = next;
    while ((beside[clear] ?? Number.NaN) < LEGS_CLEAR_METRES) clear += away;
    const from = beside[next] ?? Number.NaN;
    const parted = (beside[clear - away] ?? Number.NaN) - from;
    const over = Math.abs(alongAt(clear - away) - alongAt(next));
    if (
      !(Math.abs(alongAt(clear) - alongAt(next)) <= LEGS_PART_METRES) &&
      !(parted * LEGS_PARTING_METRES > (LEGS_CLEAR_METRES - from) * over)
    ) {
      continue;
    }
    // ⚠️ Nor a leg the rider is still on, where the two part this soon: they are
    // on it for longer than the other lies along it, and would cross bare ground.
    if ((legs[leg + 2] as number) - alongAt(clear) <= CORNER_PARTS_WHOLE_METRES) continue;
    for (let row = next; row >= 0 && row < rows; row += away) {
      retraced[row] = 1;
      if ((alongAt(row) - alongAt(clear)) * away >= LEG_GROUND_METRES) break;
    }
  }
  // ⚠️ **At a turning point a pass is not drawn right up to the turn, or
  // drawn right up to it.** The last few metres either side of the turn are
  // drawn in the last metre of ground (@see BEND_SMOOTHING_METRES), so the
  // two passes' points there are centimetres apart across and along the
  // drawn road alike, and the test above can find neither the other's: they
  // stayed drawn on the pass that was not, a bow tie across the road between
  // the two, and the ground round the turn (`landform.ts`
  // §`retracedRoles`) was never built. So a pass not drawn within
  // {@link RETRACE_TURN_ROWS} points of a turn is not drawn up to it. The
  // turning point itself carries the normal of the pass that arrives at it
  // (@see ribbonNormals), so it is that pass's.
  for (const row of turns) {
    for (let step = 1; step <= RETRACE_TURN_ROWS && row + step < rows; step += 1) {
      if (retraced[row + step] === 1) {
        retraced.fill(1, row + 1, row + step);
        break;
      }
    }
    for (let step = 0; step <= RETRACE_TURN_ROWS && row - step >= 0; step += 1) {
      if (retraced[row - step] === 1) {
        retraced.fill(1, row - step, row + 1);
        break;
      }
    }
  }
  turning?.near.push(...turns, ...tips);
  turning?.wide.push(...wideTips);
  return retraced;
}

/**
 * The point where the road turns back between two of a corridor's points
 * that lie on each other's pass running opposite ways, for
 * {@link retracedRows} — #3061: a point of `tips` between the two, or else
 * the point between them furthest in plan from the first, added to `tips`.
 *
 * ⚠️ **Why it is needed.** {@link ribbonNormals} finds a turning point only
 * where one joint of the drawn road faces back. The smoothed road rounds a
 * reversal made at one recorded point, as the owner's 172° turnaround is,
 * over several joints, none of which does, so its two passes were chosen
 * point by point, each the nearer the camera's target. Two points of the two
 * passes are not each other's nearest, so for some frames about the change
 * both were not drawn under the rider, or both were. Found once and kept,
 * the turn decides every pair across it, so the frame changes pass at once.
 */
function tipBetween(
  centre: readonly CorridorPoint[],
  tips: number[],
  low: number,
  high: number,
): number {
  const known = tips.find((at) => at >= low && at < high);
  if (known !== undefined) return known;
  const from = centre[low] as CorridorPoint;
  let tip = low;
  let furthest = -1;
  for (let row = low + 1; row < high; row += 1) {
    const point = centre[row] as CorridorPoint;
    const away = (point.x - from.x) ** 2 + (point.z - from.z) ** 2;
    if (away > furthest) {
      furthest = away;
      tip = row;
    }
  }
  tips.push(tip);
  return tip;
}

/**
 * How far up the road from the rider {@link retracedRows} measures which pass
 * is nearer, in metres: **25**, where the chase camera looks —
 * `camera.ts` §`CAMERA_TARGET_AHEAD_METRES`, which `out-and-back.test.ts` holds
 * this to. A copy rather than an import: `camera.ts` reaches the HUD, and this
 * file is imported by modules that must not (`delivery/targets.test.ts`).
 */
export const RETRACE_LOOK_AHEAD_METRES = 25;

/**
 * How many points either side of a turning point {@link retracedRows} carries
 * a pass's not being drawn up to the turn: **8**, 16 m of road at the
 * corridor's two-metre step — more than the 10 m either side of the turn the
 * drawn road gathers into its last metre.
 */
const RETRACE_TURN_ROWS = 8;

/** How far a corridor must turn before {@link retracedRows} looks: **120°**. */
const RETRACE_TURN_RADIANS = (2 * Math.PI) / 3;

/**
 * How far along the road either side of the tip of a turn
 * {@link steadiedAtTurns} puts the corridor's points at whole steps from it,
 * in metres: **100** — #3254.
 *
 * ⚠️ **Not the 30 m it was.** That covered the turn itself, and the owner's
 * second capture (PR #3262's tablet check) put what was left of the flashing
 * on the sharp bend just before it. Where the stretch steadied ends, the
 * points beyond it slide and those inside it do not, so a bend across its end
 * is drawn on a different set of points on every frame: a 120° bend 40 m
 * before the turn flashed so in `turnaround-markings.test.ts`. A hundred
 * metres takes in the road the rider sees coming up to the turn, and leaves
 * the rest of the corridor's points where they were: steadied to the far
 * end, a turn 400 m ahead would move every point by the rider, and the
 * ground there with them (`landform.test.ts` §"lets the meeting height go
 * along the road, far from any seam").
 */
const TURN_STEADY_METRES = 100;

/**
 * How far from the tip of a turn {@link steadiedAtTurns} counts another of
 * the turning points {@link retracedRows} found as the same turn, in metres:
 * **60** — #3254. A turn's rows are found twice, as a joint that faces back
 * and as a tip (@see tipBetween), a few metres apart.
 */
const SAME_TURN_METRES = 60;

/**
 * How far either side of a turning point's row {@link turnTip} looks for the
 * tip of the turn, in metres: **12**, the {@link BEND_SMOOTHING_METRES} the
 * drawn road gathers into its last metre there, and a step.
 */
const TURN_TIP_SEARCH_METRES = BEND_SMOOTHING_METRES + CORRIDOR_STEP_METRES;

/**
 * The corridor's points within {@link TURN_STEADY_METRES} of the tip of a
 * turn ({@link turnTip}) moved to the nearest whole `step` from it: the tip
 * nearest each point, of the turning points
 * (`turning`, as {@link retracedRows} found them) whose road really turns
 * back ({@link turnsBack}) — #3254 — and whether the legs of one run along each
 * other ({@link legsRunAlong}). Undefined where there is no such turn.
 *
 * ⚠️ **What made the turnaround flash.** A corridor's points are a fixed
 * distance apart from wherever the rider is, so they slide along the road with
 * the rider and stand somewhere else on it every frame. On a straight that
 * moves nothing a rider can see. At a turning point it does: the
 * road's last ten metres either side of the turn are drawn in its last metre
 * (@see BEND_SMOOTHING_METRES), and the edge lines are laid across normals
 * that swing through half a turn over those few points, so the end of the
 * road round the turn — the white edge line most of all — was a different
 * polygon every frame. The owner's tablet recorded it as single-frame flashes
 * of the right-hand edge line as the rider swung round the turn (#3254's
 * capture, frames 2709 onwards). Placed from the tip, the same points are
 * drawn every frame, so the end of the road holds still.
 *
 * ⚠️ **From the tip, not from whole steps of the odometer.** The ground round
 * the turn (`landform.ts` §`retracedRoles`) is built on these points too, and
 * where they fall decides whether it opens a hole beside the turn, lies within
 * 0.3 m of the other pass's ground, or closes a fan (`out-and-back.test.ts`,
 * `landform-passes.test.ts`). While the points slid that was some frames of
 * every turnaround, by turns; at whole steps of the odometer it would be every
 * frame of some routes. With a point on the tip every one of those suites'
 * frames is clear of the first two, and the fan holds still (#3254).
 *
 * ⚠️ **The far points, a `gridStep` apart from row `denseRows` on, at whole
 * grid steps from it** — #4594. Put at whole 2 m `step`s they still slid, 2 m
 * at a time with the rider and back 10 m every five: the line between the far
 * pass and the way out, which the ground is held level to, moved with them,
 * and the hills beside a 172° turn went up and down 9 m from 140 m before it.
 *
 * Every corridor point is the same distance from wherever the rider is, so
 * every one is moved by the same amount, half a step either way at most, and
 * the road keeps its order: the points either side of the stretch moved are a
 * step and that amount apart, as are two turns' points where they meet,
 * half-way between their tips. The first and the last point are not moved, so
 * the corridor reaches as far as before.
 */
function steadiedAtTurns(
  profile: RouteProfile,
  origin: CorridorOrigin,
  centre: readonly CorridorPoint[],
  turning: TurnRows,
  step: number,
  smoothing: number,
  denseRows: number,
  gridStep: number,
): { readonly centre: CorridorPoint[]; readonly runsAlong: boolean } | undefined {
  const tips: number[] = [];
  let runsAlong = false;
  // The near ones first: a wide one within SAME_TURN_METRES of a turn that
  // the corridor's two passes meet at is not taken for it.
  for (const rows of [turning.near, turning.wide]) {
    for (const row of rows) {
      const along = (centre[row] as CorridorPoint).along;
      if (tips.some((tip) => Math.abs(tip - along) <= SAME_TURN_METRES)) continue;
      const tip = turnTip(profile, origin, along, smoothing);
      if (!turnsBack(profile, origin, tip, smoothing)) continue;
      const isAlong = legsRunAlong(profile, origin, tip, smoothing);
      if (rows === turning.wide && !isAlong) continue;
      runsAlong ||= isAlong;
      tips.push(tip);
    }
  }
  if (tips.length === 0) return undefined;
  let steadied: CorridorPoint[] | undefined;
  for (let row = 1; row + 1 < centre.length; row += 1) {
    const point = centre[row] as CorridorPoint;
    let tip = tips[0] as number;
    for (const along of tips) {
      if (Math.abs(point.along - along) < Math.abs(point.along - tip)) tip = along;
    }
    const apart = row >= denseRows ? gridStep : step;
    const at = tip + Math.round((point.along - tip) / apart) * apart;
    if (!(Math.abs(at - tip) <= TURN_STEADY_METRES) || at === point.along) continue;
    steadied ??= centre.slice();
    steadied[row] = pointAt(profile, origin, at, smoothing);
  }
  return { centre: steadied ?? [...centre], runsAlong };
}

/**
 * The odometer of the tip of the turn whose row is at `along`: where the
 * drawn road reaches furthest the way it arrives at the tip, within
 * {@link TURN_TIP_SEARCH_METRES} — #3254. A function of the road and not of
 * where the corridor's points happen to be, so every frame finds the same one
 * to within a millimetre: `turnaround-markings.test.ts` reads no paint that
 * moves for it.
 *
 * ⚠️ **The way it arrives AT THE TIP, so the search is run again from the tip
 * it found until it stays there** (at most {@link TURN_TIP_PASSES} times). One
 * search reads the heading the road arrives on from the {@link TURN_TIP_SEARCH_METRES}
 * before the row it starts from, and that row slides with the rider. Where a
 * bend comes within twice that of the tip, the heading swung as the row slid,
 * the tip slid with it, and every point placed from it: the owner's second
 * capture, the edge line on the bend before the turn a few pixels off from one
 * frame to the next (PR #3262's tablet check). Run from the tip, the heading
 * is the tip's own, and the passes settle on it whichever row they start from.
 */
function turnTip(
  profile: RouteProfile,
  origin: CorridorOrigin,
  along: number,
  smoothing: number,
): number {
  let tip = along;
  for (let pass = 0; pass < TURN_TIP_PASSES; pass += 1) {
    const next = tipFrom(profile, origin, tip, smoothing);
    const moved = Math.abs(next - tip);
    tip = next;
    if (!(moved > TURN_TIP_TOLERANCE_METRES)) break;
  }
  return Math.round(tip / TURN_TIP_ROUNDING_METRES) * TURN_TIP_ROUNDING_METRES;
}

/** The most searches {@link turnTip} runs to settle on a tip: **12**. */
const TURN_TIP_PASSES = 12;

/**
 * Whether the drawn road really turns back at `tip`: whether, from
 * {@link TURN_TIP_SEARCH_METRES} before it to as far after, it ends up less
 * than that far from where it was — #3254. At a one-point turnaround the two
 * are the width between the way out and the way back apart, a few metres; a
 * bend of 120° over the same road leaves them some twenty apart.
 *
 * ⚠️ **What it is for.** {@link retracedRows} reports a bend tight enough for
 * the road beyond it to come near the road before it as a turning point on
 * some frames and not others, as the points slide. Taken as a turn, that bend's
 * "tip" put out the real turn's, on those frames alone: the bend 40 m before the
 * turn in `turnaround-markings.test.ts` then flashed once every two metres.
 * This is a function of the road at the tip, so it is the same every frame.
 */
function turnsBack(
  profile: RouteProfile,
  origin: CorridorOrigin,
  tip: number,
  smoothing: number,
): boolean {
  const reach = TURN_TIP_SEARCH_METRES;
  return chordAcross(profile, origin, tip, reach, smoothing) < reach;
}

/**
 * Whether the road's two legs at `tip` run along each other the opposite way,
 * as {@link retracedRows} asks of each point, but asked of the road and not of
 * the corridor's points — #4605.
 *
 * ⚠️ **What it is for.** Two straight legs at a 150° turn are 30° apart, which
 * is {@link RETRACE_HEADING_COSINE} itself: rounding decided for each point of
 * each frame whether the other leg was found, so {@link RoadCorridor.steadied}
 * went on and off 201 times in 370 m, and hills beside the turn with it. Asked
 * at the tip the answer is every frame's. And it is asked a twentieth of
 * a degree inside that limit, past any rounding, so that a turn of two straight
 * legs taken here is one every frame finds.
 *
 * The legs are read from 24 m to 36 m from the tip. Nearer, the drawn road is
 * still coming out of the turn: {@link BEND_SMOOTHING_METRES}, and up to one
 * grid step of the route that cuts the corner.
 */
function legsRunAlong(
  profile: RouteProfile,
  origin: CorridorOrigin,
  tip: number,
  smoothing: number,
): boolean {
  const reach = TURN_TIP_SEARCH_METRES;
  const legFrom = (at: number): { readonly x: number; readonly z: number } => {
    const from = drawnGroundPosition(profile, origin, distanceOnRoute(profile, at), smoothing);
    const to = drawnGroundPosition(
      profile,
      origin,
      distanceOnRoute(profile, at + reach),
      smoothing,
    );
    return { x: to.x - from.x, z: to.z - from.z };
  };
  const before = legFrom(tip - 3 * reach);
  const after = legFrom(tip + 2 * reach);
  const long = Math.hypot(before.x, before.z) * Math.hypot(after.x, after.z);
  return -(before.x * after.x + before.z * after.z) > LEGS_RUN_ALONG_COSINE * long;
}

/** {@link legsRunAlong}'s limit: the legs within **29.95°** of running back along each other. */
const LEGS_RUN_ALONG_COSINE = Math.cos((29.95 * Math.PI) / 180);

/**
 * One search for {@link turnTip}: the odometer within
 * {@link TURN_TIP_SEARCH_METRES} of `along` where the drawn road reaches
 * furthest the way it arrives at `along`.
 *
 * Found by golden-section search, which holds because averaged over
 * {@link BEND_SMOOTHING_METRES}, how far the drawn road has come the way it
 * arrived rises to the tip and falls after it.
 */
function tipFrom(
  profile: RouteProfile,
  origin: CorridorOrigin,
  along: number,
  smoothing: number,
): number {
  const reach = TURN_TIP_SEARCH_METRES;
  const placeAt = (at: number): { readonly x: number; readonly z: number } =>
    drawnGroundPosition(profile, origin, distanceOnRoute(profile, at), smoothing);
  const from = placeAt(along - 2 * reach);
  const towards = placeAt(along - reach);
  const headingX = towards.x - from.x;
  const headingZ = towards.z - from.z;
  const come = (at: number): number => {
    const point = placeAt(at);
    return (point.x - from.x) * headingX + (point.z - from.z) * headingZ;
  };
  const ratio = (Math.sqrt(5) - 1) / 2;
  let low = along - reach;
  let high = along + reach;
  let left = high - ratio * (high - low);
  let right = low + ratio * (high - low);
  let atLeft = come(left);
  let atRight = come(right);
  while (high - low > TURN_TIP_TOLERANCE_METRES) {
    if (atLeft < atRight) {
      low = left;
      left = right;
      atLeft = atRight;
      right = low + ratio * (high - low);
      atRight = come(right);
    } else {
      high = right;
      right = left;
      atRight = atLeft;
      left = high - ratio * (high - low);
      atLeft = come(left);
    }
  }
  return (low + high) / 2;
}

/**
 * How far apart in plan the drawn road is `reach` metres before `tip` and as far after it.
 * Exported for the test that holds {@link chordReader} to it.
 */
export function chordAcross(
  profile: RouteProfile,
  origin: CorridorOrigin,
  tip: number,
  reach: number,
  smoothing: number,
): number {
  const before = drawnGroundPosition(
    profile,
    origin,
    distanceOnRoute(profile, tip - reach),
    smoothing,
  );
  const after = drawnGroundPosition(
    profile,
    origin,
    distanceOnRoute(profile, tip + reach),
    smoothing,
  );
  return Math.hypot(after.x - before.x, after.z - before.z);
}

/** How closely {@link turnTip} finds the tip, in metres: a tenth of a millimetre. */
const TURN_TIP_TOLERANCE_METRES = 1e-4;

/** What {@link turnTip} rounds the tip to, in metres: a millimetre. */
const TURN_TIP_ROUNDING_METRES = 1e-3;

/**
 * Where each corridor point's nearest point of another pass of the road is,
 * as {@link retracedRows} found it, one entry a point — #3061: its odometer,
 * `NaN` where the point lies on no other pass, and where it is.
 */
export interface TurnPartners {
  readonly along: Float64Array;
  readonly across: Float64Array;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly z: Float64Array;
}

/**
 * How far back from a turning point, along the pass the rider is on, the
 * drawn pass is laid along it in full while the rider comes up to the turn,
 * in metres: **30** — #3061. The {@link RETRACE_LOOK_AHEAD_METRES} in which
 * the frame has changed pass, and the 4.5 m the chase camera sits behind the
 * rider (`camera.ts` §`CAMERA_BEHIND_METRES`), so that where the drawn road
 * leaves the rider's pass is behind the camera at the change.
 * @see towardTheRidersPass
 */
const TURN_HOLD_METRES = 30;

/**
 * And over how much road beyond that the drawn pass is eased from the
 * rider's pass back to its own place, in metres: **20** — #3061.
 * @see towardTheRidersPass
 */
const TURN_HOLD_BLEND_METRES = 20;

/**
 * Over how much of the ride to the turn, at least, a point of the far pass is
 * eased back from the rider's pass to its own place, in metres: **10** —
 * #3061. A point that far or further before the turn, along the rider's
 * pass, is eased over the ride from it to the turn, but never over more than
 * {@link RETRACE_LOOK_AHEAD_METRES}: so the point under the rider is on the
 * rider's pass until the last 10 m, and a point eases at the rate the two
 * passes part along a straight reversal, wherever it is.
 * @see towardTheRidersPass
 */
const TURN_EASE_METRES = 10;

/**
 * How near the turn a point of the far pass is moved less, in metres: **5** —
 * #3061. In the last 5 m to the turn it is moved by the share of them its
 * other pass is from the turn, so the turn keeps its own shape: moved all the
 * way there, the return of an out-and-back recorded a metre over was laid on
 * the way out up to its turning point, and the ground's rows round the turn
 * fanned (`landform.ts` §`fannedPairs`).
 * @see towardTheRidersPass
 */
const TURN_TIP_METRES = 5;

/**
 * How far from the rider's pass a point of the far pass is still moved
 * towards it, in metres: **10.5**, a road and a half — #3061, #3140. Moved
 * all the way within {@link RETRACE_OVERLAP_METRES}, where the rider's pass is
 * not drawn, and less the further out beyond that, so that where the two
 * passes part the drawn road leaves the rider's pass along a taper rather
 * than at a step. #3061's taper was the half road from its 3.5 m overlap to a
 * road's width; since #3140's overlap is a road's width, the same half road
 * past it.
 * @see towardTheRidersPass
 */
const TURN_MOVE_REACH_METRES = 1.5 * ROAD_WIDTH_METRES;

/**
 * {@link towardTheRidersPass}' share of the move for each point, kept from
 * one frame to the next — #4594's review: on a return 7.5 m to 10.5 m over
 * every frame of the last 200 m moves a point. Written whole before it is
 * read in the one call; NON-REENTRANT, as `landform.ts`' lent scratch is.
 */
let lentShares = new Float64Array(0);

/**
 * How far a drawn point of the far pass may be moved more than the drawn
 * point before or after it, per metre of road between them, in metres:
 * **1** — #4594. Where a return lies more than a lane over, the point each
 * one is moved towards jumps, coming out of the turn, from the turn's own
 * arc to the rider's straight pass, and the share moved with it: measured
 * on a return 10 m over, from nothing to 5.6 m in one 2 m row. The drawn
 * road stepped sideways there, back across its own turn, and the ground
 * laid across the route's cross-sections (@see corridorNormals) stopped
 * 4 m out wherever one crossed that turn, leaving a wedge with no ground
 * from the turn to the fog.
 *
 * ⚠️ **It also acts where the move did not step back across the turn.**
 * Before this cap the steepest step between drawn neighbours, the last
 * {@link TURN_TIP_METRES} to the turn, was 0.11 m a metre on a return 1 m
 * over, 0.35 at 3 m, 0.86 at 4 m, 1.31 at 5 m, 1.69 at 6 m and 2.33 at 7 m,
 * and 1.78 and 1.31 on 155° and 160° one-point turns (#4594's second
 * review). So on returns 5 m over and wider, and on those turns, the first
 * drawn points past the turn now reach the rider's pass over two or three
 * rows rather than one, and at the pass change they lie up to 1.4 m off it
 * (6 m return): the drawn road 17 m to 21 m ahead of the camera shifts by up
 * to about 2.4 m in the frame of the change, where it shifted by 0.5 m, a
 * small exception to "nothing within sight of the camera moves at the
 * change" (@see towardTheRidersPass). Measured, a cap of 1.5 m a metre or
 * more takes the shift back to about 0.5 m on most of those returns but
 * brings back the holes: over 3 000 points summed over the last 200 m on
 * the returns 9.5 m and 10 m over. A tablet ride on a return 6 m to 9 m
 * over is what can say whether the shift shows.
 * @see towardTheRidersPass
 */
const TURN_MOVE_SLOPE = 1;

/**
 * Lowers `shares` IN PLACE so that no drawn point is moved more than
 * {@link TURN_MOVE_SLOPE} a metre further than the drawn point next to it,
 * either way along the road — #4594. A point whose road is not drawn
 * ({@link RoadCorridor.retraced} 1) is not moved and is passed over: its
 * neighbours either side are held to each other across it.
 */
function withoutSideSteps(
  centre: readonly CorridorPoint[],
  retraced: Uint8Array,
  partners: TurnPartners,
  shares: Float64Array,
): void {
  const moved = (row: number): number => {
    const share = shares[row] as number;
    if (!(share > 0)) return 0;
    const point = centre[row] as CorridorPoint;
    return (
      share *
      Math.hypot((partners.x[row] as number) - point.x, (partners.z[row] as number) - point.z)
    );
  };
  for (const step of [1, -1]) {
    let previous = -1;
    for (
      let row = step === 1 ? 0 : centre.length - 1;
      row >= 0 && row < centre.length;
      row += step
    ) {
      if (retraced[row] === 1) continue;
      if (previous >= 0 && (shares[row] as number) > 0) {
        const span = Math.abs(
          (centre[row] as CorridorPoint).along - (centre[previous] as CorridorPoint).along,
        );
        const most = moved(previous) + TURN_MOVE_SLOPE * span;
        const own = moved(row);
        if (own > most) shares[row] = ((shares[row] as number) * most) / own;
      }
      previous = row;
    }
  }
}

/**
 * The corridor's points as the road and the ground are drawn on them — #3061:
 * {@link retracedRows}' drawn pass, but coming up to a turning point after the
 * frame has changed pass, laid along the pass the rider is on.
 *
 * ⚠️ **Why the drawn road does not jump under the rider.** The frame changes
 * pass when the camera's target rounds the turn, {@link RETRACE_LOOK_AHEAD_METRES}
 * before it. A return recorded to one side lies as far over, and at a
 * one-point reversal it lies up to half the road over where the change is
 * made, so the road and the ground moved sideways under the rider by that in
 * one frame, and the rider rode the last 25 m beside the drawn road. So from
 * the change to the turn, each drawn point of the far pass is moved towards
 * its nearest point of the rider's pass: all the way at the change, where the
 * frame before drew the rider's pass there, and none at the turn, where the
 * two passes meet and the rider goes on along the far one, eased between the
 * two over {@link TURN_EASE_METRES} to {@link RETRACE_LOOK_AHEAD_METRES} of
 * the ride. Back from the turn, along the rider's pass, it is moved all the
 * way for {@link TURN_HOLD_METRES} and eased back to its own place over the
 * next {@link TURN_HOLD_BLEND_METRES}, so nothing within sight of the camera
 * moves at the change; across, it is moved less beyond
 * {@link RETRACE_OVERLAP_METRES} and not at all past
 * {@link TURN_MOVE_REACH_METRES}; and in the last {@link TURN_TIP_METRES} to
 * the turn, less again. #4594: and never more than {@link TURN_MOVE_SLOPE} a
 * metre further than the drawn point beside it along the road, which on a
 * return 5 m over or wider leaves the first points past the turn short of
 * the rider's pass at the change (the exception that constant states).
 *
 * Only where the road and the ground are drawn: every point keeps its route
 * distance and its odometer, so the grade, the trainer and the odometer are
 * the route's (ADR 0060 D-3), and the rider is drawn on the drawn line as
 * before. A pass not drawn is not moved. The same points, not a copy, where
 * nothing is moved.
 */
function towardTheRidersPass(
  centre: readonly CorridorPoint[],
  retraced: Uint8Array,
  partners: TurnPartners,
  rider: number,
  route: RouteProfile | undefined,
): readonly CorridorPoint[] {
  let shares: Float64Array | undefined;
  for (let row = 0; row < centre.length; row += 1) {
    const partner = partners.along[row] as number;
    const point = centre[row] as CorridorPoint;
    // A drawn point whose other pass is behind it along the road, where the
    // road turns back half way between the two (in route distance, a
    // reversal is as far from either), and the rider has still to get there.
    if (retraced[row] === 1 || !(partner < point.along)) continue;
    const turnAlong = (point.along + partner) / 2;
    if (!(turnAlong > rider)) continue;
    if (route !== undefined && legsBothDrawn(route, turnAlong, rider + RETRACE_LOOK_AHEAD_METRES)) {
      continue;
    }
    // How far before the turn the other pass's point is, along the rider's.
    const before = turnAlong - partner;
    const toGo = Math.min(
      1,
      (turnAlong - rider) / Math.min(RETRACE_LOOK_AHEAD_METRES, Math.max(TURN_EASE_METRES, before)),
    );
    const back = before - TURN_HOLD_METRES;
    const held = back > 0 ? Math.max(0, 1 - back / TURN_HOLD_BLEND_METRES) : 1;
    const beside = (partners.across[row] as number) - RETRACE_OVERLAP_METRES;
    const near =
      beside > 0 ? Math.max(0, 1 - beside / (TURN_MOVE_REACH_METRES - RETRACE_OVERLAP_METRES)) : 1;
    const share = toGo * held * near * Math.min(1, before / TURN_TIP_METRES);
    if (!(share > 0)) continue;
    if (shares === undefined) {
      if (lentShares.length < centre.length) lentShares = new Float64Array(centre.length);
      shares = lentShares.subarray(0, centre.length);
      shares.fill(0);
    }
    shares[row] = share;
  }
  if (shares === undefined) return centre;
  withoutSideSteps(centre, retraced, partners, shares);
  let moved: CorridorPoint[] | undefined;
  for (let row = 0; row < centre.length; row += 1) {
    const share = shares[row] as number;
    if (!(share > 0)) continue;
    const point = centre[row] as CorridorPoint;
    moved ??= centre.slice();
    moved[row] = {
      ...point,
      x: point.x + ((partners.x[row] as number) - point.x) * share,
      y: point.y + ((partners.y[row] as number) - point.y) * share,
      z: point.z + ((partners.z[row] as number) - point.z) * share,
    };
  }
  return moved ?? centre;
}

/** A stretch of road left unpainted, as odometer readings — #3133. @see roadCorridor */
export interface UnpaintedStretch {
  readonly from: number;
  readonly to: number;
}

const NO_UNPAINTED: readonly UnpaintedStretch[] = [];

/** Whether odometer readings `from` to `to` reach into any of `stretches`. */
function within(stretches: readonly UnpaintedStretch[], from: number, to: number): boolean {
  for (const stretch of stretches) {
    if (to >= stretch.from && from <= stretch.to) return true;
  }
  return false;
}

/**
 * Widens the centreline into a ribbon of {@link ROAD_COLUMNS} columns.
 *
 * The two outermost lanes are the edge lines and the middle one is the
 * carriageway, which is the only lane the gradient tint reaches: paint does not
 * change colour with the hill under it.
 */
function writeSurface(
  profile: RouteProfile,
  centre: readonly CorridorPoint[],
  normals: Float64Array,
  vertices: Float32Array,
  colours: Float32Array,
  unpainted: readonly UnpaintedStretch[],
): void {
  for (let index = 0; index < centre.length; index += 1) {
    const here = centre[index] as CorridorPoint;
    const normalX = normals[index * 2] as number;
    const normalZ = normals[index * 2 + 1] as number;
    // Read at the point's own **route** distance, not at the odometer it was
    // built for: the gradient is a property of the road, so on a loop the same
    // place is the same climb on every lap. @see CorridorPoint.distance
    const tint = roadTint(gradeAt(profile, here.distance));
    // #3133: no edge line across a junction the route turns through.
    const bare = within(unpainted, here.along, here.along);
    for (let column = 0; column < ROAD_COLUMNS; column += 1) {
      const offset = COLUMN_OFFSETS[column] as number;
      const at = (index * ROAD_COLUMNS + column) * 3;
      vertices[at] = here.x + normalX * offset;
      vertices[at + 1] = here.y;
      vertices[at + 2] = here.z + normalZ * offset;
      const painted =
        !bare && (column < FIRST_CARRIAGEWAY_COLUMN || column > LAST_CARRIAGEWAY_COLUMN);
      writeLinearColour(colours, at, painted ? MARKING_COLOUR : tint);
    }
  }
}

/**
 * Where a corridor's points are along the road — #543.
 *
 * Point `k` of the first `denseGridSteps · pieces + 1` is at odometer
 * `start + k · gridStep / pieces`; after those, one point per grid step to the
 * corridor's far end. How many there are is a function of the configuration
 * only, so a corridor's point count never changes as the rider moves and every
 * buffer built on it keeps its size (#240's NFR-3, #469).
 */
interface RibbonLayout {
  readonly start: number;
  readonly gridStep: number;
  readonly pieces: number;
  readonly denseGridSteps: number;
}

/**
 * The ribbon coordinate of an odometer reading: `k` at point `k`, and
 * fractional between two — the inverse of {@link RibbonLayout}.
 */
function ribbonParameter(layout: RibbonLayout, odometer: number): number {
  const offset = odometer - layout.start;
  const denseLength = layout.denseGridSteps * layout.gridStep;
  if (offset <= denseLength) {
    return (offset * layout.pieces) / layout.gridStep;
  }
  return layout.denseGridSteps * layout.pieces + (offset - denseLength) / layout.gridStep;
}

/**
 * The ribbon coordinate of an odometer reading, found on the points' own
 * odometers rather than from {@link RibbonLayout} — #3254, for a corridor
 * {@link steadiedAtTurns} moved points of. `k` at point `k`, fractional
 * between two, and clamped to the ends.
 */
function alongParameter(centre: readonly CorridorPoint[], odometer: number): number {
  const last = centre.length - 1;
  if (!(odometer > (centre[0] as CorridorPoint).along)) return 0;
  if (!(odometer < (centre[last] as CorridorPoint).along)) return last;
  let low = 0;
  let high = last;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if ((centre[middle] as CorridorPoint).along <= odometer) low = middle;
    else high = middle;
  }
  const from = (centre[low] as CorridorPoint).along;
  const to = (centre[high] as CorridorPoint).along;
  return low + (odometer - from) / (to - from);
}

/** Everything {@link writeCentreLine} needs that is not the centreline itself. */
interface CentreLineRequest {
  readonly atDistance: number;
  readonly behind: number;
  readonly layout: RibbonLayout;
  /**
   * #3254: whether some points are not where {@link layout} says
   * (@see steadiedAtTurns), so a mark's ends are found on the points' own odometers.
   */
  readonly steadied: boolean;
  readonly firstVertex: number;
  readonly slots: number;
  readonly vertices: Float32Array;
  readonly colours: Float32Array;
  /** {@link RoadCorridor.retraced}: a mark that touches one of its points is not drawn. */
  readonly retraced: Uint8Array;
  /** #3133: a mark that reaches into one of these is not drawn. @see roadCorridor */
  readonly unpainted: readonly UnpaintedStretch[];
}

/**
 * Lays the broken centre line down the middle of the corridor.
 *
 * ## The mark grid is in route distance, and that is the whole of #242
 *
 * A mark begins at every whole multiple of {@link CENTRE_LINE_PERIOD_METRES}
 * **along the route**, so a mark that starts 1 230 m into a ride starts there
 * on every rebuild, at every corridor stride, and on every lap of a loop. Two
 * consequences, and they are the first two acceptance criteria of #242:
 *
 * - **The period is metres, not vertices.** `roadCorridor` strides its
 *   centreline when a profile's grid is fine enough to exceed
 *   {@link MAXIMUM_CORRIDOR_QUADS}, so a mark drawn one-per-corridor-point
 *   would be ten metres apart on one route and fifty on another. A rider reads
 *   speed off this; a period that grew with the length of the route they
 *   imported would be a false speed cue on exactly the long routes where speed
 *   matters most.
 * - **The pattern does not crawl.** The rider's own distance appears here only
 *   through `floor`, so advancing them by a fraction of a grid point moves
 *   which marks are in view and moves no mark. A pattern re-phased on every
 *   rebuild slides along the road at a speed unrelated to the rider's, and it
 *   is the single most noticeable artefact this file could ship.
 *
 * ## Why the marks are placed on the ribbon's own parameter and not by position
 *
 * A mark's ends are interpolated along the ribbon at {@link ribbonParameter},
 * which is exact: `pointAt` places the ribbon's points where
 * {@link RibbonLayout} says, so the parameter *is* the ribbon coordinate of
 * that route distance. (It was `(odometer - start) / step` until #543 made the
 * step finer near the rider than beyond.)
 *
 * ⚠️ **It carried a phase correction until #323 and no longer does, and a
 * reviewer who remembers one is reading the old file.** `pointAt` used to snap
 * a corridor point's `x` and `z` to the nearest profile grid point while
 * interpolating its height, so the ribbon's vertices sat at whole grid
 * coordinates and the corridor's first point was generally *not* at the grid
 * coordinate its odometer implied. The correction — the difference between the
 * two, in ribbon points — is what put a mark back where the geometry said that
 * route distance was. #323 removed the snapping, because it was freezing the
 * whole world for a grid cell at a time; with it gone the correction is the
 * error, and leaving it in moved every mark by up to half a grid cell. Both
 * `#242` tests above went red on exactly that.
 *
 * ⚠️ It is exact everywhere `distanceOnRoute` did not clamp, which is
 * everywhere except beyond the two ends of a point-to-point route. There the
 * ribbon is degenerate anyway — every point past the end is the same point —
 * so there is nothing for a mark to be misplaced on.
 */
function writeCentreLine(
  profile: RouteProfile,
  centre: readonly CorridorPoint[],
  normals: Float64Array,
  request: CentreLineRequest,
): void {
  const { layout, vertices, colours } = request;
  const half = CENTRE_LINE_WIDTH_METRES / 2;
  const lastIndex = centre.length - 1;

  // An odometer is not a route distance once a lap has been ridden, and the
  // marks are painted on the road. @see CorridorPoint.along
  const routeAtRider = distanceOnRoute(profile, request.atDistance);
  const odometerOffset = request.atDistance - routeAtRider;
  const firstMark =
    Math.floor((routeAtRider - request.behind) / CENTRE_LINE_PERIOD_METRES) *
    CENTRE_LINE_PERIOD_METRES;

  for (let slot = 0; slot < request.slots; slot += 1) {
    const from = firstMark + slot * CENTRE_LINE_PERIOD_METRES + odometerOffset;
    const to = from + CENTRE_LINE_MARK_METRES;
    // Clamped to the ribbon rather than dropped. A mark whose whole length is
    // outside collapses to one parameter, which makes its four vertices
    // coincide and its two triangles cover no pixels at all.
    const parameter = (odometer: number): number =>
      request.steadied ? alongParameter(centre, odometer) : ribbonParameter(layout, odometer);
    const fromParameter = clamp(parameter(from), 0, lastIndex);
    let toParameter = clamp(parameter(to), 0, lastIndex);
    // #1996: a mark on a pass this corridor draws elsewhere is that
    // pass's, so it is folded to nothing here, as a mark past the ends is.
    for (let row = Math.floor(fromParameter); row <= Math.ceil(toParameter); row += 1) {
      if (request.retraced[row] === 1) {
        toParameter = fromParameter;
        break;
      }
    }
    // #3133: nor is one across a junction the route turns through.
    if (within(request.unpainted, from, to)) toParameter = fromParameter;

    const at = (request.firstVertex + slot * 4) * 3;
    writeMarkEdge(centre, normals, fromParameter, half, vertices, at);
    writeMarkEdge(centre, normals, toParameter, half, vertices, at + 6);
    for (let corner = 0; corner < 4; corner += 1) {
      writeLinearColour(colours, at + corner * 3, MARKING_COLOUR);
    }
  }
}

/** The two vertices across one end of a mark, at a ribbon parameter. */
function writeMarkEdge(
  centre: readonly CorridorPoint[],
  normals: Float64Array,
  parameter: number,
  halfWidth: number,
  vertices: Float32Array,
  at: number,
): void {
  const index = Math.min(centre.length - 2, Math.max(0, Math.floor(parameter)));
  const fraction = parameter - index;
  const from = centre[index] as CorridorPoint;
  const to = centre[index + 1] as CorridorPoint;
  const x = from.x + (to.x - from.x) * fraction;
  const y = from.y + (to.y - from.y) * fraction + CENTRE_LINE_LIFT_METRES;
  const z = from.z + (to.z - from.z) * fraction;
  const normalX = normals[index * 2] as number;
  const normalZ = normals[index * 2 + 1] as number;
  vertices[at] = x + normalX * halfWidth;
  vertices[at + 1] = y;
  vertices[at + 2] = z + normalZ * halfWidth;
  vertices[at + 3] = x - normalX * halfWidth;
  vertices[at + 4] = y;
  vertices[at + 5] = z - normalZ * halfWidth;
}

/**
 * The last index list built, and the three numbers that determined it.
 *
 * ⚠️ **A frame-rate optimisation, and the reason {@link RoadCorridor.indices}
 * is borrowed rather than owned.** `roadCorridor` runs inside
 * `requestAnimationFrame`, and for a fixed corridor configuration
 * {@link roadIndices}' three arguments do not change from one frame to the
 * next: the default 10 m-grid corridor rebuilt an identical 1 116-entry
 * `Uint32Array` — 4.5 kB — sixty times a second, on the thread GATT
 * notifications arrive on. #240's NFR-2.
 *
 * Handing the same instance back is safe because the renderer *copies* what it
 * is given into its own buffer rather than keeping the reference
 * (`three-renderer.ts` §`upload`); nothing in the program mutates a corridor's
 * indices. The key is every input the list depends on — `ROAD_COLUMNS` is a
 * constant — so the cache cannot return a stale list for a corridor whose shape
 * changed.
 */
let lastIndices:
  | {
      readonly pointCount: number;
      readonly slots: number;
      readonly firstMarkVertex: number;
      readonly indices: Uint32Array;
    }
  | undefined;

/**
 * Two triangles per quad, for every lane of the ribbon and every mark.
 *
 * One index list for the whole road, because there is one mesh. The winding is
 * consistent within a lane and is not relied on: the road's material is
 * double-sided, which is what lets a rider see the underside of a ribbon that
 * crests in front of them.
 */
function roadIndices(pointCount: number, slots: number, firstMarkVertex: number): Uint32Array {
  const cached = lastIndices;
  if (
    cached !== undefined &&
    cached.pointCount === pointCount &&
    cached.slots === slots &&
    cached.firstMarkVertex === firstMarkVertex
  ) {
    return cached.indices;
  }

  // Two columns per lane — see {@link ROAD_COLUMNS}, which counts both edge
  // lines and the carriageway.
  const lanes = ROAD_COLUMNS / 2;
  const segments = Math.max(0, pointCount - 1);
  const indices = new Uint32Array((lanes * segments + slots) * 6);
  let at = 0;
  const quad = (a: number, b: number, c: number, d: number): void => {
    indices[at] = a;
    indices[at + 1] = b;
    indices[at + 2] = c;
    indices[at + 3] = b;
    indices[at + 4] = d;
    indices[at + 5] = c;
    at += 6;
  };
  for (let lane = 0; lane < lanes; lane += 1) {
    const left = lane * 2;
    for (let segment = 0; segment < segments; segment += 1) {
      const here = segment * ROAD_COLUMNS + left;
      const next = (segment + 1) * ROAD_COLUMNS + left;
      quad(here, here + 1, next, next + 1);
    }
  }
  for (let slot = 0; slot < slots; slot += 1) {
    const base = firstMarkVertex + slot * 4;
    quad(base, base + 1, base + 2, base + 3);
  }
  lastIndices = { pointCount, slots, firstMarkVertex, indices };
  return indices;
}

/**
 * sRGB byte to linear-light, precomputed for all 256 of them.
 *
 * A table rather than `Math.pow` per channel per vertex: the corridor is
 * rebuilt as the rider moves, on the thread GATT notifications arrive on
 * (#240's NFR-2), and a 460 m corridor is a few thousand channels of work.
 * The transfer function is sRGB's own, the same one `design/contrast.ts`
 * linearises with for WCAG.
 */
const LINEAR_FROM_SRGB_BYTE = new Float32Array(256).map((_unused, byte) => {
  const proportion = byte / 255;
  return proportion <= 0.04045 ? proportion / 12.92 : Math.pow((proportion + 0.055) / 1.055, 2.4);
});

/** Unpacks a `0xRRGGBB` into three linear floats. @see RoadCorridor.colours */
function writeLinearColour(colours: Float32Array, at: number, packed: number): void {
  colours[at] = LINEAR_FROM_SRGB_BYTE[(packed >> 16) & 0xff] as number;
  colours[at + 1] = LINEAR_FROM_SRGB_BYTE[(packed >> 8) & 0xff] as number;
  colours[at + 2] = LINEAR_FROM_SRGB_BYTE[packed & 0xff] as number;
}

/**
 * Per-channel blend of two packed sRGB colours. `t` is clamped to [0, 1].
 *
 * ⚠️ The twin of `world.ts`'s own `mix`, and deliberately a copy rather than a
 * shared import: `world.ts` already imports `VIEW_AHEAD_METRES` from this file,
 * so an import the other way would be a cycle. #242 says a new module for this
 * would be the wrong answer, and ten lines of arithmetic is the cheaper of the
 * two prices.
 */
function mix(from: number, to: number, t: number): number {
  const amount = clamp01(t);
  let blended = 0;
  for (let shift = 16; shift >= 0; shift -= 8) {
    const a = (from >> shift) & 0xff;
    const b = (to >> shift) & 0xff;
    blended |= Math.round(a + (b - a) * amount) << shift;
  }
  return blended;
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/**
 * How far from its tip a corner's legs may be clear of each other for them to
 * be level all the way there, and both drawn whole (@see legsBothDrawn), in
 * metres: **30** — #4986, a turn of about 164°. The legs of a corner of 147° are
 * clear 14 m from it.
 */
const CORNER_PARTS_WHOLE_METRES = 30;

/**
 * How far either side of the tip a sharper turn's two legs are drawn at one
 * height, in metres: **15** — #4986. Past this its later leg is not drawn until
 * it is clear (@see retracedRows).
 */
const TURNAROUND_LEVEL_METRES = 15;

/**
 * How far ahead of where the camera looks a turn may be for both its legs to be
 * drawn whole, in metres: **125** — #4986, 150 m from the rider. The later leg
 * is let in that far off, where it does not show. Not further: while the
 * corridor's end is in view beyond the turn, the ground there is joined to a
 * drawn road that is not doubled (`landform.ts` §`joinFarEnd`), and 200 m off
 * at 156° it opened.
 */
const LEGS_BOTH_DRAWN_METRES = 125;

/**
 * Over how much road past that each leg goes back to its own height, in
 * metres: **40** — #4986. Round a corner of 147° on a climb of 10 % the
 * drawn road is then nowhere steeper than 22 %, and round one of 164° than 27 %.
 */
const CORNER_FADE_METRES = 40;

/**
 * The least road two corners must leave each other to go back over, in metres:
 * **10** — #4986. Two nearer than that are drawn at the route's own heights: in
 * less, the road would be a step.
 */
const CORNER_FADE_LEAST_METRES = 10;

/**
 * How far apart the road {@link TURN_TIP_SEARCH_METRES} before a corner's tip
 * and as far after it is, at most, for the corner to be sharp, in metres:
 * **13** — #4986, a turn of about 115°. The legs of a corner of 110° were
 * measured nowhere over each other, and those of one of 120° were.
 */
const SHARP_CORNER_METRES = 13;

/**
 * How far from its tip a corner's legs are clear of each other at the latest,
 * for them to be drawn at one height, in metres: **60** — #4986, a turn of
 * about 172°. Legs that run on side by side are never clear, so no height
 * they were given would do: the way back of a turnaround is not drawn (@see
 * retracedRows), and is drawn at its own grade where the rider is on it.
 */
const CORNER_PARTS_METRES = 60;

/**
 * How far under the leg before it a sharp corner's later leg is drawn, in
 * metres: **0.005** — #4986. At one height to the millimetre, which of the two
 * was in front was decided by rounding: where they cross, one leg's edge line
 * came and went in pieces over the other's tarmac as the rider moved. Too
 * little to see, and at the angle a rider sees a road from it is centimetres.
 */
const LATER_LEG_UNDER_METRES = 0.005;

/** A corner whose two legs are drawn at one height. @see drawnElevationAt */
interface SharpCorner {
  /** Its tip, as a route distance. */
  readonly tip: number;
  /** How far either side of it the legs are at one height. */
  readonly level: number;
  /** Whether its legs are level until they are clear, so that both can be drawn. @see legsBothDrawn */
  readonly parts: boolean;
  /** Over how much road each goes back to its own height, before it and after it. */
  before: number;
  after: number;
}

/**
 * Whether both legs of the turn at `turnAlong` on the odometer are drawn whole
 * for a camera looking at `reference`, neither hidden under the other
 * ({@link retracedRows}) nor laid along it ({@link towardTheRidersPass}) — #4986.
 *
 * ⚠️ **What keeps the road drawn under the rider.** The frame hides the leg
 * they are on 25 m before the turn, and draws the other in its place. Where
 * the legs part sooner than that, on a turn of 152° to 164°, the other is up to
 * 9 m to one side, and the rider crossed bare ground. Such a corner's legs are
 * level until they are clear, so nothing needs hiding.
 */
function legsBothDrawn(profile: RouteProfile, turnAlong: number, reference: number): boolean {
  if (turnAlong - reference > LEGS_BOTH_DRAWN_METRES) return false;
  const corners = sharpCorners(profile);
  if (corners.length === 0) return false;
  const at = distanceOnRoute(profile, turnAlong);
  const next = cornerFrom(corners, at);
  // The corner before and the one after, round the lap on a loop.
  for (let index = next - 1; index <= next; index += 1) {
    const { tip, parts } = corners[(index + corners.length) % corners.length] as SharpCorner;
    if (parts && Math.abs(pastTip(profile, at, tip)) < TURN_TIP_SEARCH_METRES) return true;
  }
  return false;
}

/** The index of the first of `corners` at or past `at`, or how many there are. */
function cornerFrom(corners: readonly SharpCorner[], at: number): number {
  let low = 0;
  let high = corners.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((corners[middle] as SharpCorner).tip < at) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** How far past a corner's tip a route distance is, under nought before it: the short way round a lap. */
function pastTip(profile: RouteProfile, at: number, tip: number): number {
  const total: number = profile.totalDistance;
  return profile.loop ? at - tip - Math.round((at - tip) / total) * total : at - tip;
}

/**
 * Where the road at a corner near `along` is folded the tightest: where the
 * drawn road {@link TURN_TIP_SEARCH_METRES} before it and as far after it are
 * nearest to each other — #4986. The corner is alike either side of it, where
 * {@link turnTip}'s place, furthest the way the road came, is 3 m past it on a
 * corner of 120°.
 */
function foldTip(
  profile: RouteProfile,
  along: number,
  chord: (tip: number, reach: number) => number,
): number {
  let low = along - TURN_TIP_SEARCH_METRES;
  let high = along + TURN_TIP_SEARCH_METRES;
  while (high - low > TURN_TIP_ROUNDING_METRES) {
    const third = (high - low) / 3;
    const left = chord(low + third, TURN_TIP_SEARCH_METRES);
    const right = chord(high - third, TURN_TIP_SEARCH_METRES);
    if (left < right) high -= third;
    else low += third;
  }
  return distanceOnRoute(profile, (low + high) / 2);
}

/**
 * {@link chordAcross} along one route, bit for bit, for {@link sharpCorners},
 * which asks it some hundred times for each place a road is folded — #5173.
 *
 * ⚠️ **The sums of {@link drawnGroundPosition} written out, on purpose**, with
 * nothing called and nothing made for each place: a route that turns back on
 * itself every 40 m asks half a million, before its first frame. A place whose
 * window is not well inside one lap is {@link chordAcross}'s own.
 *
 * ⚠️ **The last bit counts.** {@link foldTip} compares two chords that may tie, so
 * one rounded another way can move a corner, or on a coarse grid lose it: 15 of
 * 146,263 random loops on the 10 m grid did, before `place` below was wrapped
 * as `distanceOnRoute` wraps it (the review of PR #5183).
 */
export function chordReader(
  profile: RouteProfile,
  origin: CorridorOrigin,
  smoothing: number,
): (tip: number, reach: number) => number {
  const { xs, zs, sumX, sumZ } = centrelineIntegral(profile, origin);
  const total: number = profile.totalDistance;
  const resolution: number = profile.resolution;
  const last = xs.length - 2;
  // What `distanceOnRoute` rounds a loop's place by, for a place inside the lap:
  // `((d % total) + total) % total`, where neither `%` rounds.
  const wrap = profile.loop ? total : 0;
  return (tip, reach) => {
    // Off the ends, or across a loop's wrap: not the plain difference below. A
    // metre is kept from both, which that rounding can take a window over.
    if (tip - reach - smoothing < 1 || tip + reach + smoothing > total - 1) {
      return chordAcross(profile, origin, tip, reach, smoothing);
    }
    let x = 0;
    let z = 0;
    for (let side = -1; side <= 1; side += 2) {
      const place = tip + side * reach + wrap - wrap;
      let meanX = 0;
      let meanZ = 0;
      for (let end = -1; end <= 1; end += 2) {
        const distance = place + end * smoothing;
        const raw = distance / resolution;
        const index = Math.max(0, Math.min(Math.floor(raw), last));
        const fraction = Math.max(0, Math.min(1, raw - index));
        const x0 = xs[index] as number;
        const z0 = zs[index] as number;
        const toX = x0 + ((xs[index + 1] as number) - x0) * fraction;
        const toZ = z0 + ((zs[index + 1] as number) - z0) * fraction;
        const length = distance - index * resolution;
        meanX += end * ((sumX[index] as number) + ((x0 + toX) / 2) * length);
        meanZ += end * ((sumZ[index] as number) + ((z0 + toZ) / 2) * length);
      }
      x += side * (meanX / (2 * smoothing));
      z += side * (meanZ / (2 * smoothing));
    }
    return Math.hypot(x, z);
  };
}

/** {@link sharpCorners}' answer for each route. */
const sharpCornersOf = new WeakMap<RouteProfile, readonly SharpCorner[]>();

/**
 * The route's sharp corners, in route order, found once a route — #4986. From
 * the road alone and not from where a corridor's points happen to stand, so
 * every frame, and every reader, finds the same ones.
 */
function sharpCorners(profile: RouteProfile): readonly SharpCorner[] {
  const known = sharpCornersOf.get(profile);
  if (known !== undefined) return known;
  const origin = corridorOrigin(profile);
  const total: number = profile.totalDistance;
  const smoothing = BEND_SMOOTHING_METRES;
  const corners: SharpCorner[] = [];
  const reach = TURN_TIP_SEARCH_METRES;
  const chord = chordReader(profile, origin, smoothing);
  // The road turns at its grid's points, so a corner is at one or between two.
  const step = profile.resolution / 2;
  // An end of a point-to-point route has no road past it to be level with.
  const end = profile.loop ? 0 : reach + step;
  for (let along = end; along <= total - end; along += step) {
    if (!(chord(along, reach) < SHARP_CORNER_METRES)) continue;
    const tip = foldTip(profile, along, chord);
    const known = (corner: SharpCorner): boolean =>
      Math.abs(pastTip(profile, tip, corner.tip)) < reach;
    if (corners.some(known)) continue;
    let clear = 1;
    while (clear < CORNER_PARTS_METRES && chord(tip, clear) < LEGS_CLEAR_METRES) {
      clear += 1;
    }
    // One road ridden out and back, or a switchback's two legs side by side.
    if (clear === CORNER_PARTS_METRES) continue;
    // And go on parting: a return a lane over is clear as soon, and runs beside the way out.
    const parts =
      clear <= CORNER_PARTS_WHOLE_METRES && chord(tip, 2 * clear) > 1.5 * LEGS_CLEAR_METRES;
    corners.push({
      tip,
      level: parts ? clear : Math.min(clear, TURNAROUND_LEVEL_METRES),
      parts,
      before: CORNER_FADE_METRES,
      after: CORNER_FADE_METRES,
    });
  }
  corners.sort((a, b) => a.tip - b.tip);
  corners.forEach((corner, index) => {
    const last = index === corners.length - 1;
    if (last && !profile.loop) return;
    const next = corners[last ? 0 : index + 1] as SharpCorner;
    const between = next.tip - corner.tip + (last ? total : 0) - corner.level - next.level;
    corner.after = Math.min(corner.after, between / 2);
    next.before = Math.min(next.before, between / 2);
  });
  const kept = corners.filter(
    ({ before, after }) => Math.min(before, after) >= CORNER_FADE_LEAST_METRES,
  );
  sharpCornersOf.set(profile, kept);
  return kept;
}

/**
 * How high the road is DRAWN at a route distance, in metres above the sea —
 * #4986: the route's own height, but round a sharp corner on a climb.
 *
 * ⚠️ **What stops one leg of a tight corner lying over the other.** Where a
 * road folds back on itself its two legs are nearer to each other than a road
 * is wide, and on a climb the later one is metres higher: its carriageway, and
 * the ground at its edge, was drawn over the road being ridden, up to 2.3 m
 * over it on a corner of 147° at 10 %. So each place and the one as far the
 * other side of the tip are drawn at one height, half way between their two,
 * until the legs are clear of each other, and go back to their own from there:
 * as a hairpin is built. A corner on the level, or on a crest with a leg
 * falling away alike on either side, is as it was.
 *
 * ⚠️ **A function of the route and not of the rider**: nothing rises or sinks
 * as they come up to it. ⚠️ **But an open-world ride's route changes under its
 * rider when they turn round**, and the road is drawn at the new one's height
 * from that frame: a U-turn 30 m before a corner of 147° on a climb of 10 %
 * takes the corner off the route, and the drawn road 3.05 m down at once, where
 * the route's own height moves 1.00 m (4.26 m, 40 m before one of 164°). Not
 * eased: that needs the route before the turn, which nothing here has (#4997).
 * A junction's choice moves nothing: it is made 100 m out, and this reaches 70 m.
 * ⚠️ **And only where the road is drawn.** The grade, the
 * trainer, the odometer and the HUD read `packages/domain` §`elevationAt`,
 * which is the route's.
 *
 * Everything that stands on or beside the drawn road takes the road's height
 * from here, or it stands off it by as much.
 */
export function drawnElevationAt(profile: RouteProfile, along: number): number {
  const at = distanceOnRoute(profile, along);
  const own: number = elevationAt(profile, at);
  const corners = sharpCorners(profile);
  if (corners.length === 0) return own;
  // The corner before and the one after, round the lap on a loop.
  const next = cornerFrom(corners, at);
  for (const index of [next - 1, next]) {
    const corner = corners[(index + corners.length) % corners.length] as SharpCorner;
    const past = pastTip(profile, at, corner.tip);
    const beyond = Math.abs(past) - corner.level;
    const share = 1 - smooth(beyond / (past < 0 ? corner.before : corner.after));
    if (!(share > 0)) continue;
    const opposite: number = elevationAt(profile, distanceOnRoute(profile, corner.tip - past));
    const under = corner.parts && past > 0 ? LATER_LEG_UNDER_METRES * Math.min(1, past / 2) : 0;
    return own + ((opposite - own) / 2 - under) * share;
  }
  return own;
}

/** From nought to one with no kink at either end, held outside them. */
function smooth(share: number): number {
  const t = clamp01(share);
  return t * t * (3 - 2 * t);
}

/**
 * One centreline point, projected and wrapped.
 *
 * The wrap is applied to the *geometry* and recorded in `distance`; the
 * unwrapped `along` it was asked for is kept beside it. @see CorridorPoint.along
 */
function pointAt(
  profile: RouteProfile,
  origin: CorridorOrigin,
  along: number,
  smoothing: number,
): CorridorPoint {
  // `distanceOnRoute` wraps a loop and clamps a point-to-point route, which is
  // exactly the behaviour the corridor wants at both ends: on a loop the road
  // continues, and on a straight route it stops rather than extrapolating into
  // terrain that was never surveyed.
  const wrapped = distanceOnRoute(profile, along);
  // ⚠️ **`positionAt`, which interpolates between the two grid points either
  // side, and NOT `positions[Math.round(wrapped / resolution)]`, which is what
  // this was until #323.** Rounding made every centreline point — and with it
  // the chase camera, which is placed on one — hold completely still for a
  // whole grid cell and then jump the width of one: at a route's nominal 10 m
  // grid and a plausible 8 m/s, 1.25 seconds of frozen world followed by a
  // ten-metre jump. `elevationAt` on the next line always interpolated, so the
  // camera rose and fell smoothly over ground that was standing still, which
  // is why the symptom read as a frame-rate problem rather than as a
  // resolution one.
  //
  // `gradeAt` in the same package states the rule this was breaking, about the
  // gradient it writes to a trainer: *"a held value steps by the whole
  // difference between two grid points every time the rider crosses one"*.
  // `scatter.ts` and `hud/plan.ts` were already reading positions this way;
  // this file was the one that was not.
  //
  // #543: and since then averaged over {@link BEND_SMOOTHING_METRES} either
  // side, so a corner in the source file is drawn as a bend.
  const ground = drawnGroundPosition(profile, origin, wrapped, smoothing);
  return {
    x: ground.x,
    // The control keeps the route's own heights, as it keeps its corners.
    y:
      (smoothing > 0 ? drawnElevationAt(profile, wrapped) : elevationAt(profile, wrapped)) -
      origin.elevation,
    z: ground.z,
    distance: wrapped,
    along,
  };
}

/**
 * Where the road is DRAWN at a route distance, in local metres — the same
 * point {@link roadCorridor} puts the ribbon's centreline through there. #543's
 * review.
 *
 * ⚠️ **Anything that stands ON or BESIDE the drawn road reads this, never
 * `positionAt`.** Since #543 the ribbon runs up to about 1.9 m inside the
 * route's own vertex at a planner's 45° corner, so a part placed from the
 * route's centreline stands that far off the road it belongs to. The review
 * measured a bridge parapet 1.27 m into the carriageway at a 45° corner on the
 * valley floor; `waterways.ts` §`bridgeParts` and §`waterSurface` read this
 * since. ⚠️ **So do the scenery and the settlements since #571**, through
 * {@link drawnRoadFrame}: this comment used to say they were placed beside the
 * ROUTE with a verge to spare and deliberately did not, and at a planner's 90°
 * corner the verge was not to spare — a conifer 0.18 m from the drawn road's
 * centreline, and the end of a hedge 0.3 m into its carriageway, measured by
 * `corner-placement.test.ts`.
 *
 * `distance` is an odometer reading: it is wrapped (a loop) or clamped (a
 * line) exactly as {@link roadCorridor}'s own points are.
 */
export function drawnRoadPosition(
  profile: RouteProfile,
  origin: CorridorOrigin,
  distance: number,
): { readonly x: number; readonly z: number } {
  return drawnGroundPosition(
    profile,
    origin,
    distanceOnRoute(profile, distance),
    BEND_SMOOTHING_METRES,
  );
}

/**
 * Where the road is DRAWN at a route distance and which way its normal — its
 * RIGHT, since #583; called its left before — points there, in local metres —
 * #571. `undefined` where the drawn road has no direction at all.
 *
 * The normal is a forward difference over one {@link CORRIDOR_STEP_METRES},
 * which is how {@link ribbonNormals} takes the ribbon's own; where that is
 * degenerate — the far end of a point-to-point route, whose next point is
 * clamped onto this one — the backward difference instead.
 *
 * ⚠️ **What `scatter.ts` and `settlements.ts` stand things beside.** Until
 * #571 both built this frame from the ROUTE's centreline, which is where the
 * ribbon ran until #543 rounded its corners; at a planner's 90° corner that put
 * field boundaries and trees in the carriageway a rider sees. On a straight
 * the two are the same line, and nothing moves.
 */
export function drawnRoadFrame(
  profile: RouteProfile,
  origin: CorridorOrigin,
  distance: number,
):
  | { readonly x: number; readonly z: number; readonly normalX: number; readonly normalZ: number }
  | undefined {
  const here = drawnRoadPosition(profile, origin, distance);
  const ahead = drawnRoadPosition(profile, origin, distance + CORRIDOR_STEP_METRES);
  let dx = ahead.x - here.x;
  let dz = ahead.z - here.z;
  if (!(Math.hypot(dx, dz) > DEGENERATE_TANGENT_METRES)) {
    const behind = drawnRoadPosition(profile, origin, distance - CORRIDOR_STEP_METRES);
    dx = here.x - behind.x;
    dz = here.z - behind.z;
  }
  const length = Math.hypot(dx, dz);
  if (!(length > DEGENERATE_TANGENT_METRES)) {
    return undefined;
  }
  return { x: here.x, z: here.z, normalX: -dz / length, normalZ: dx / length };
}

/**
 * Below this, the road has no direction at all: **a micrometre**. Moved here
 * from `scatter.ts` by #571, with {@link drawnRoadFrame}.
 *
 * Not zero, because the two points either side of an out-and-back's turning
 * point are the *same* point reached by two different sums of the same
 * floats, and they come back differing in their last bits rather than not at
 * all. A baseline that measures 10⁻¹³ m is not a direction; it is the rounding
 * error, and normalising it would turn that error into a bearing — which is
 * also why {@link drawnRoadFrame} takes a forward difference and not a centred
 * one, which is degenerate at exactly that turning point.
 */
export const DEGENERATE_TANGENT_METRES = 1e-6;

/**
 * Where the road is DRAWN at a route distance: the mean of the route's own
 * centreline over {@link BEND_SMOOTHING_METRES} either side of it — #543.
 *
 * ## Exact, not sampled
 *
 * `positionAt` is linear between two profile grid points, so the centreline is
 * a polyline in route distance and its mean over a window is a sum of
 * trapezoids, one per grid cell the window crosses: exact, with no sampling
 * phase. ⚠️ **That is not a nicety.** The corridor is rebuilt from the rider's
 * distance every frame, so its points slide along the road; a mean taken from
 * samples at fixed offsets from each point would change slightly as the rider
 * moved and the road would shimmer. This answer is a function of `wrapped`
 * alone, so the same place is drawn in the same place on every frame and every
 * lap.
 *
 * ## The two ends of a point-to-point route
 *
 * The window shrinks to fit inside `[0, totalDistance]`, reaching zero at each
 * end, so the drawn road starts and finishes exactly where the route does. A
 * window running off the end onto the clamped start point would pull the
 * whole first ten metres back toward it — a road that began a couple of
 * metres short of the start line. A loop has no ends: its window runs across
 * the wrap, and `positionAt` wraps with it.
 */
function drawnGroundPosition(
  profile: RouteProfile,
  origin: CorridorOrigin,
  wrapped: number,
  smoothing: number,
): { readonly x: number; readonly z: number } {
  const total: number = profile.totalDistance;
  const half = profile.loop ? smoothing : Math.min(smoothing, wrapped, total - wrapped);
  if (!(half > 0)) {
    return localGroundPosition(origin, positionAt(profile, wrapped));
  }
  const low = wrapped - half;
  const high = wrapped + half;
  if (low >= 0 && high < total) {
    // Inside one lap: the difference of the running integral at the window's
    // two ends. @see centrelineIntegral
    const integral = centrelineIntegral(profile, origin).at;
    const from = integral(low);
    const to = integral(high);
    return { x: (to.x - from.x) / (2 * half), z: (to.z - from.z) / (2 * half) };
  }
  // Across a loop's wrap (a point-to-point route's window never leaves
  // `[0, totalDistance]`): the cells summed one at a time, with `positionAt`
  // wrapping at each end. ⚠️ **Kept rather than folded into the integral**,
  // because at the wrap the two are NOT the same function on a loop that does
  // not close: a profile stored as a line and marked a loop afterwards — the
  // #440 control — jumps there, and summing the cell that ends ON the wrap
  // reads its far end as the start of the next lap. `terrain.test.ts` §"the
  // control — the same loop as a pre-#440 build stored it" is what said so.
  const resolution: number = profile.resolution;
  let from = low;
  let fromPosition = localGroundPosition(origin, positionAt(profile, from));
  let sumX = 0;
  let sumZ = 0;
  // The breakpoints are the grid points inside the window — whole multiples of
  // the resolution, on a loop's unwrapped distance.
  for (let node = Math.floor(low / resolution) + 1; ; node += 1) {
    const to = Math.min(high, node * resolution);
    const toPosition = localGroundPosition(origin, positionAt(profile, to));
    const length = to - from;
    sumX += ((fromPosition.x + toPosition.x) / 2) * length;
    sumZ += ((fromPosition.z + toPosition.z) / 2) * length;
    if (to >= high) {
      break;
    }
    from = to;
    fromPosition = toPosition;
  }
  return { x: sumX / (2 * half), z: sumZ / (2 * half) };
}

/**
 * The route's own centreline integrated along route distance, from the start
 * to a distance inside one lap — #569's cost, measured in its pull request.
 *
 * ⚠️ **The same sum of trapezoids {@link drawnGroundPosition} always took, with
 * its whole cells added up once per route instead of once per point.** The
 * integral at a distance is a table entry at the grid point below it plus one
 * partial trapezoid, and a window's mean is the difference at its two ends —
 * still exact, still a function of route distance alone, so nothing shimmers.
 * Summing the cells afresh cost about four `positionAt` calls a point, each a
 * fresh `GeographicPosition` through two range-checked brands, on 135 points
 * every frame on the thread GATT notifications arrive on.
 *
 * Cached against the profile OBJECT — `waterways.ts` §`computed` argues why
 * that is the one key that cannot go stale — and against the origin's two
 * numbers as well, so a caller with another origin gets another table rather
 * than a wrong one.
 *
 * ⚠️ **It holds ONE origin per profile** (#581, from #569's review). A second
 * origin for the same profile rebuilds the table and REPLACES the first, so two
 * callers alternating origins over one profile rebuild it on every call — still
 * correct, never cheap. Nothing does that today: a ride has one origin, which
 * is what `terrain.test.ts` §"draws the road from the origin it is handed"
 * holds from the correctness side only. A caller that needs two is a reason to
 * key on the origin too, not to share this entry.
 */
function centrelineIntegral(profile: RouteProfile, origin: CorridorOrigin): CentrelineIntegral {
  const cached = centrelineIntegrals.get(profile);
  if (
    cached !== undefined &&
    cached.latitude === origin.latitude &&
    cached.longitude === origin.longitude
  ) {
    return cached;
  }
  const count = profile.positions.length;
  const resolution: number = profile.resolution;
  const xs = new Float64Array(count);
  const zs = new Float64Array(count);
  for (let index = 0; index < count; index += 1) {
    const ground = localGroundPosition(origin, profile.positions[index] as GeographicPosition);
    xs[index] = ground.x;
    zs[index] = ground.z;
  }
  const sumX = new Float64Array(count);
  const sumZ = new Float64Array(count);
  for (let index = 1; index < count; index += 1) {
    sumX[index] =
      (sumX[index - 1] as number) +
      (((xs[index - 1] as number) + (xs[index] as number)) / 2) * resolution;
    sumZ[index] =
      (sumZ[index - 1] as number) +
      (((zs[index - 1] as number) + (zs[index] as number)) / 2) * resolution;
  }
  // The index and the fraction are `positionAt`'s own — the domain's `gridAt`,
  // clamped the same way — so this integrates exactly the polyline it reads.
  const at = (distance: number): { x: number; z: number } => {
    const raw = distance / resolution;
    const index = Math.max(0, Math.min(Math.floor(raw), count - 2));
    const fraction = Math.max(0, Math.min(1, raw - index));
    const x0 = xs[index] as number;
    const z0 = zs[index] as number;
    const x = x0 + ((xs[index + 1] as number) - x0) * fraction;
    const z = z0 + ((zs[index + 1] as number) - z0) * fraction;
    const length = distance - index * resolution;
    return {
      x: (sumX[index] as number) + ((x0 + x) / 2) * length,
      z: (sumZ[index] as number) + ((z0 + z) / 2) * length,
    };
  };
  const { latitude, longitude } = origin;
  const integral = { latitude, longitude, xs, zs, sumX, sumZ, at };
  centrelineIntegrals.set(profile, integral);
  return integral;
}

/** @see centrelineIntegral */
interface CentrelineIntegral {
  readonly latitude: number;
  readonly longitude: number;
  /** The route's grid points in the plane. */
  readonly xs: Float64Array;
  readonly zs: Float64Array;
  /** The integral at each of them. */
  readonly sumX: Float64Array;
  readonly sumZ: Float64Array;
  /** The integral at a distance inside one lap. */
  readonly at: (distance: number) => { readonly x: number; readonly z: number };
}

const centrelineIntegrals = new WeakMap<RouteProfile, CentrelineIntegral>();
