// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the game needs of a 3D renderer, and nothing more.
 *
 * The same seam as `map/port.ts`, for the same reason and with the same honest
 * caveat. Every module in `game/` but `three-renderer.ts` is written against
 * these interfaces, and `three-renderer.ts` is the one place `three` is named.
 *
 * ## Why the seam is worth more here than it was for the map
 *
 * jsdom implements no WebGL, so a `WebGLRenderer` cannot be constructed in the
 * Vitest suite — exactly as `maplibregl.Map` cannot. But where `map/` had only a
 * style object and a coordinate array on this side of the boundary, the game has
 * considerably more: the fixed-tick simulation (`simulation.ts`), the corridor
 * geometry (`terrain.ts`), the quality ladder (`quality.ts`) and the whole HUD
 * (`hud/`). All of it is asserted in jsdom.
 *
 * What is left behind this interface is genuinely only *"turn these vertices
 * into pixels"* — which is the part three.js is responsible for and the part
 * this project has no business re-testing. The browser gate (§4f) checks the one
 * thing that is genuinely ours and genuinely needs a GL context: that a renderer
 * **constructs against a real context and draws a frame** with the geometry we
 * built. `game.browser.spec.ts` is that check.
 *
 * ## What the seam does not buy, stated rather than papered over
 *
 * ⚠️ It does not tell you the scene **looks right**. Nothing here does. A
 * screenshot comparison would need a reference image, and #19 forbids deriving
 * one from another product while there is nothing else to compare against.
 *
 * ⚠️ It does not discharge #91's third criterion — the 60-minute run on the
 * device floor recording frame times, which since #2289 are the ladder's only
 * input. That needs the hardware, and it is recorded as outstanding in
 * `README.md` beside this file.
 */

import type { Billboard } from './billboards';
import type { DressingPiece } from './course-dressing';
import type { PlacedStand } from './gantry';
import type { BicyclePaint, KitColour, RiderBody } from '@onyourleft/store';

import type { FootwayPiece } from './footway-surfaces';
import type { HorizonRelief, TerrainMesh } from './landform';
import type { ParkDressingInView } from './park-dressing';
import type { MovingCar } from './moving-car-frame';
import type { ParkedCarsInView } from './parked-cars';
import type { FieldLifeInView } from './field-life';
import type { GroundCoverInView } from './ground-cover';
import type { StoredIndex } from './light-file';
import type { MappedBuildingsInView } from './mapped-buildings';
import type { Embankment } from './overpasses';
import type { PeopleInView } from './people';
import type { SceneryCyclist } from './scenery-cyclists';
import type { QualitySettings } from './quality';
import type { RealisticWorldOutcome } from './realistic-assets';
import type { RoadSign } from './road-signs';
import type { ScatterItem } from './scatter';
import type { Season } from './season';
import type { SideRoad } from './cross-streets';
import type { StreetNamesInView } from './street-names';
import type { SignalPost } from './traffic-lights';
import type { FurnitureItem, VillageStreet } from './streets';
import type { RoadCorridor } from './terrain';
import type { GuardRailPart } from './roadside-safety';
import type { BridgePart, WaterSurface } from './waterways';
import type { WorldStyle } from './world';

/**
 * Where the chase camera is, in the corridor's local metres.
 *
 * ⚠️ **`CAMERA_BEHIND_METRES` lived here until #424 and does not any more** — a
 * reviewer who remembers this file exporting it is reading the old one. It was
 * here because `world.test.ts` needs it and must not import `three`; `camera.ts`
 * meets the same need and holds the other three numbers of the composition
 * beside it.
 */
export interface CameraPose {
  /**
   * The point the eye stands `CAMERA_BEHIND_METRES` behind, along the heading.
   *
   * On a straight it is the rider's position on the road — ⚠️ since #499 on
   * their LINE, moved across the road with them (`scene.ts` §`cameraPose`), so
   * the rider stays in the middle of the frame where `camera.ts`
   * §`riderFrameBox` puts them. ⚠️ **In a bend it is not the rider since
   * #1994**: the eye stays straight back from the rider along the road's
   * tangent, the camera looks from there at the road ahead, and this is the
   * point on that sight line. `scene.ts` §`chaseRider` is the rider.
   */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /**
   * Which way the camera LOOKS, as a unit vector in the ground plane: from the
   * eye toward the point on the road it looks at (`scene.ts` §`cameraPose`).
   *
   * ⚠️ **Not the road's tangent at the rider since #1994**, and a reviewer who
   * remembers it as "which way the rider is facing" is reading the old file.
   * On a straight the two are the same; in a bend this one points through the
   * bend at the road ahead, and `GameView` damps it from frame to frame
   * (`camera.ts` §`dampedHeading`, §`turnedPose`). A marker's own front is
   * {@link RiderMarker.headingX}, never this.
   */
  readonly headingX: number;
  readonly headingZ: number;
  /**
   * How far past {@link x}/{@link z}, over the ground along the heading, the
   * camera's target is — #1994: the point on the road it looks at, which is
   * `CAMERA_TARGET_AHEAD_METRES` up the route on a straight and nearer in a
   * bend (`scene.ts` §`cameraPose` says how much nearer, and why).
   *
   * Required for {@link eyeRoadY}'s reason: a pose that left it out would
   * compile and aim every bend's camera past the road into the field.
   */
  readonly targetAheadMetres: number;
  /**
   * The road's height under the CAMERA — `CAMERA_BEHIND_METRES` back along the
   * route from the rider — #424.
   *
   * ⚠️ **Required, where an optional field with a level-road default would
   * have been less work**, and `RiderMarker.crankAngle` just below records what
   * that shape costs: an optional field nobody supplies is a hole no gate in
   * this repository can see, and `botDistance` was exactly that before #237. A
   * pose with no `eyeRoadY` would compile, render, and hold the camera level
   * over every hill for ever. `camera.ts` §`cameraRig` says what the two
   * heights are for.
   */
  readonly eyeRoadY: number;
  /** The road's height where the camera LOOKS: up to `CAMERA_TARGET_AHEAD_METRES` up the route, nearer in a bend (`scene.ts` §`cameraPose`). @see targetAheadMetres */
  readonly targetRoadY: number;
}

/**
 * What a rider is doing, as far as anyone can tell — #1999's inputs to
 * `posture.ts`. Each rider carries what it has: the rider their sensors, the
 * pacer its simulated power, the ghost and a room's riders their speed alone.
 */
export interface RidingInputs {
  /**
   * The cadence turning the cranks, in rpm — `bicycle.ts` §`turningCadence`,
   * so `undefined` exactly when the HUD shows none, and always on a rider with
   * no cadence sensor.
   */
  readonly cadence: number | undefined;
  /** The live power, in watts; `undefined` when there is no live reading. */
  readonly power: number | undefined;
  /** The grade under the rider, in per cent. */
  readonly grade: number;
  /** How fast the rider is going, in metres per second. */
  readonly speed: number;
}

/** A crash being drawn on a rider — #2493. @see RiderMarker.crash */
export interface RiderCrashLook {
  /**
   * Where in the crash clip the body is: the seconds since the crash, which
   * the clip is made on and played on as drawn (#3022; `delivery/crash-look.ts`).
   */
  readonly seconds: number;
  /** Which way they fall: the rider's right (`1`) or left (`-1`). */
  readonly side: 1 | -1;
  /**
   * How far the BODY is blended toward the clip's pose: 0 the ride's, 1 the
   * clip's (`delivery/crash-look.ts` §`crashBodyShare`). ⚠️ Not the roll's
   * share, which {@link RiderMarker.lean} already carries.
   */
  readonly share: number;
}

/** A marker on the road: the rider, the bot (#92), the ghost (#93), or another real rider in a room (#783). */
export interface RiderMarker {
  /**
   * Which of the three this is.
   *
   * ⚠️ Carried as a **kind** rather than as a colour, because #93's third
   * criterion is that the ghost be *"visually distinct from the bot pacer and
   * from the rider"* at a glance on a bar-mounted phone. A renderer that took a
   * colour would let a caller pass the same one twice; taking the kind means the
   * distinction is the renderer's to guarantee.
   *
   * ⚠️ **What the renderer guarantees with it changed in #368**, and this note
   * used to say it gave each *"a different shape as well as a different
   * colour"*. All three are bicycles now, so colour carries the distinction
   * alone — which is a weaker position than the old one and was taken with that
   * stated: #368's own framing is that a solid is not something you race.
   * `bicycle.ts` carries the replaced argument, and the distances at which it
   * was actually checked are in
   * `docs/validation/0002-android-shell-and-game.md` Part N rather than in
   * anybody's assertion here.
   */
  readonly kind: 'rider' | 'bot' | 'ghost' | 'remote';
  /**
   * Where the bicycle's origin is — on the road surface between its two tyre
   * contacts. ⚠️ **On the rider's LINE since #499, not on the centreline**: up
   * to 3.2 m across the road (`scene.ts` §`lateralOf`). How far along the road
   * it is has not changed: that is still the odometer. ⚠️ **Except in a sharp
   * bend, since #1998**: along the road it is the odometer EASED off for the
   * bend (`bend-easing.ts`) — behind it by the speed the drawn rider lost, and
   * back on it once that is given back after the bend. Never ahead of it.
   */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /**
   * Which way this marker is facing, as a unit vector in the ground plane.
   *
   * ⚠️ **Added by #349, because a bicycle has a front and a sphere does not.**
   * The three shapes the renderer drew before it were all rotationally
   * symmetric about the vertical, so no marker had ever needed to say which way
   * it was pointing; a rider on a bicycle sideways on the road is the most
   * obviously wrong thing this frame could carry.
   *
   * ⚠️ Taken from the corridor by `scene.ts`, at the marker's **own** distance,
   * rather than from {@link CameraPose.headingX}. The two agreed for the rider
   * until #1994 and do not in a bend now: the camera looks through the bend at
   * the road ahead, while the bicycle points along the road it is on. The bot
   * and the ghost were always elsewhere on the road, round a bend of their own.
   *
   * ⚠️ **Since #1995 it is the LINE's direction, not the road's**, and a
   * reviewer who remembers it equal to the road's heading is reading the old
   * contract: it is the direction from where the rider's rear wheel is to
   * where its front wheel is (`scene.ts` §`facingAt`, across the road by
   * `racing-line.ts` §`lineSlopeAt`'s chord — a turn per metre of CENTRELINE,
   * which in a tight bend is only approximately the turn per metre of the
   * offset path the bicycle travels, a simplification kept on purpose: it
   * matters only below the hold and is no step), held to at most 12° off the
   * road under the bicycle by a smooth saturation (`scene.ts` §`facingTurn`),
   * because a hairpin's line can cross the road far faster than a bicycle
   * turns. It has no step where the line reaches the road's edge, and since
   * #2017 none where a marker crosses a corridor point: until then a bot or a
   * ghost a metre or more off the rider, which unlike the rider does cross
   * one, turned by up to 7° in a 2 cm step of a tight hairpin. Measured, not
   * proved: `line-on-the-road.test.ts` walks the rider, a bot and a ghost
   * through hairpins of radius 8 to 20 m, 2 cm at a time, and holds each step
   * under 0.5°. Facing the road while the
   * line crossed it drew every rider sliding sideways. A position across the
   * road is still measured along the ROAD's normal, the corridor's — never
   * this one's, and since #1994 never the camera's, which in a bend is turned
   * toward the road ahead.
   */
  readonly headingX: number;
  readonly headingZ: number;
  /**
   * How much the drawn road rises under the bicycle for each metre along its
   * heading — #5026: from its rear end to its front, off the corridor the
   * frame draws. Its shadow is laid by it (`contact-shadow.ts` §`onTheSlope`).
   * ⚠️ **The bicycle is not**: it is drawn level. Absent is a level road: a
   * harness frame, a test's literal marker. ⚠️ Never the grade a trainer is
   * told, which is the route's own.
   */
  readonly roadRise?: number | undefined;
  /**
   * How far the BICYCLE leans, in radians from upright — #499. Positive leans
   * its top toward the road's own normal, `(−headingZ, headingX)` — the
   * rider's RIGHT, on the screen and, since #583, on the map (it was called
   * the left until #583 made the map agree) — which is the side a bend toward
   * that normal
   * turns to, so a rider always leans INTO the bend. The renderer rolls the
   * bicycle and whoever is on it about the line between its two tyre contacts.
   *
   * ⚠️ **Since #546 this is the bicycle's lean and NOT the physics'**, and a
   * reviewer who remembers it equal to `racing-line.ts` §`leanAt` is reading
   * the old file. `leanAt` is the COMBINED lean, `tan φ = v²/(g·R)`; the body
   * stays more upright than the bicycle ({@link bodyLean}), so the bicycle
   * leans a little more than φ for the pair's centre of mass to sit at φ
   * (`bicycle.ts` §`bicycleRoll`). `bicycle.ts` §`combinedLean` of this and
   * {@link bodyLean} is φ.
   *
   * ⚠️ **Required, on {@link CameraPose.eyeRoadY}'s argument**: an optional
   * lean nobody supplied would compile, render, and draw every rider bolt
   * upright for ever — which is exactly what #499 was filed about.
   */
  readonly lean: number;
  /**
   * How far the rider's upper body is rolled RELATIVE TO THE BICYCLE, in
   * radians, about the bicycle's own `+Z` through the hips — #546. In
   * {@link lean}'s sign, and of the opposite sign to it: the body is held back
   * toward upright, by `bicycle.ts` §`UPPER_BODY_UPRIGHT_SHARE` of the
   * bicycle's lean. Nought on a rider who is not leaning.
   *
   * Required for {@link lean}'s reason: an optional roll nobody supplied would
   * draw every body leaning with its bicycle, which is what the owner ruled
   * against on 2026-09-25.
   */
  readonly bodyLean: number;
  /**
   * How much of the pedal stroke's motion this rider is drawn with, 0 to 1 —
   * #625: the realistic body's rock, pelvis roll and ankling are scaled by it
   * (`bicycle.ts` §`riderMotion`).
   *
   * **Nought whenever the cranks are not being turned by a reading**: the
   * rider's is 1 exactly while the HUD shows a cadence (#349 — `GameView`
   * hands `scene.ts` `bicycle.ts` §`cadenceTurns`), the pacer's and the
   * ghost's while they are moving, and every rider's eases to nought as the
   * cranks are parked in a tight bend (#546, `bicycle.ts` §`pedallingShare`).
   *
   * Required, on {@link lean}'s argument: an optional share nobody supplied
   * would compile, render, and draw every realistic rider as still as they
   * were before #625.
   */
  readonly pedalling: number;
  /**
   * The ride's own clock at this frame, in seconds — #625's breath. The
   * simulation's `ridden` time (`simulation.ts` §`ghostClock`), so a held or a
   * paused ride holds it, and it is never a wall clock. Required for
   * {@link pedalling}'s reason.
   */
  readonly rideSeconds: number;
  /**
   * What this rider is doing, which their drawn position on the bicycle is
   * chosen from — #1999 (`posture.ts`): standing, the drops, the tops or the
   * hoods, and how hard the body rocks.
   *
   * ⚠️ **Optional, and absent draws the rider as before #1999: seated on the
   * hoods, at an ordinary effort.** That is the UNSAFE way round
   * `check-wiring.mjs` §Limits names, so `scene.test.ts` reads it back off
   * every kind of marker `sceneFrame` builds. Absent where nothing is riding:
   * a harness frame, a test's literal marker.
   */
  readonly riding?: RidingInputs | undefined;
  /**
   * How far the cranks have turned, in radians — #349, #368.
   *
   * ⚠️ **All three carry one now, and this note used to say only the rider's
   * was read** — *"the bot is a cone and the ghost an octahedron, and neither
   * has a crank to turn"*. A reviewer who remembers that is reading the old
   * file. What is still true is that only the rider's comes from a **cadence**:
   * the bot's and the ghost's are derived from their own odometers at a fixed
   * gear by `scene.ts`, because a simulated rider has no sensor and
   * `bicycle.ts` §`simulatedCrankAngle` will not invent a rate and call one a
   * reading.
   *
   * ⚠️ **An optional field nobody supplies is exactly the hole
   * `check-wiring.mjs` §Limits says this repository's gates cannot see** — it is
   * how `SceneInput.botDistance` shipped a pacer that drew nothing (#237). So
   * `GameView.test.tsx` reads what the renderer was actually handed and fails if
   * a live cadence stops moving this number, and `game.browser.spec.ts` reads
   * the rider's own pixels back at two angles. Absent means the cranks are
   * wherever the renderer last put them, which is what the start line and the
   * browser harness want.
   */
  readonly crankAngle?: number | undefined;
  /**
   * What is written over this rider on the road — #783, and only ever on a
   * `remote` rider: the room's public name for them (#774), which only a
   * race's room sends (ADR 0051 D-3), or the seat label of the one rider
   * *Follow* chose (`room-ride.ts` §`seatLabel`). The same words the HUD gives
   * them, and nothing else about them.
   *
   * ⚠️ **The renderer draws no text.** `name-tags.ts` lays the name over the
   * world as DOM, so it costs the scene no draw call and no triangle in either
   * world; `room-wiring.test.tsx` reads it back off the page.
   */
  readonly label?: string | undefined;
  /**
   * Whether this is the one rider *Follow* chose — #783: where two names on
   * the road would meet, theirs is the one kept, because it is the one the
   * HUD's gap is to. Only ever on a `remote` rider; never an order.
   */
  readonly followed?: boolean | undefined;
  /**
   * Which of the other riders this is — #5003: the room's id for a `remote`
   * rider, the bot's own for a race's or a group ride's. The same from frame
   * to frame and no other rider's, so that the realistic world can keep a
   * rider in the body it is drawn in (`rider-detail.ts`). Never shown.
   *
   * ⚠️ **Optional, and absent is the UNSAFE way round**: a rider nobody names
   * changes bodies whenever the nearest two do. `scene.test.ts` §"#5003" reads
   * it back off every such marker `sceneFrame` builds. Absent on the rider, the
   * pacer and the ghost, who have a body of their own.
   */
  readonly who?: string | number | undefined;
  /**
   * Which body this rider is drawn as — #2839: the rider's own choice
   * (Settings), a room's word for another rider, or a simulated rider's seeded
   * one (`rider-body.ts`). Absent draws the default
   * (`rider-body.ts` §`riderBodyFor`), which is every rider before #2839.
   *
   * ⚠️ **One of two words, and drawing only**: a renderer maps it through
   * `riderBodyFor`, so nothing else selects a model, and it changes no
   * distance, speed or draft. `scene.test.ts` §"#2839" reads it off the frame.
   */
  readonly body?: RiderBody | undefined;
  /**
   * Which skin tone this rider is drawn with — #3214: an index into
   * `rider-body.ts` §`RIDER_SKIN_TONES`, which a lap race's bot is seeded
   * from its id (`rider-body.ts` §`botSkinFor`). Absent draws the first tone,
   * every rider's before #3214. The skin is drawn untinted: the kind's tint
   * colours the kit, the helmet and the bicycle only (owner, 2026-11-25).
   *
   * ⚠️ **Drawing only**, mapped through `riderSkinFor` by the renderer, so
   * anything that is not an index of the list draws the first tone. Only the
   * realistic world draws skin; the stylised rider wears long sleeves.
   */
  readonly skin?: number | undefined;
  /**
   * How this rider's lap-race hit effect looks on this frame — #1902, only
   * while an item's slow-down runs on them (`lap-race/in-view.ts`
   * §`hitLook`). Carried on the marker so the effect is drawn exactly where
   * the rider is, wherever `scene.ts` moved them across the road.
   * `three-renderer.ts` §`LapRaceBelt` draws every marker's in ONE instanced
   * call. Absent on every ordinary ride and on a racer nothing has hit.
   */
  readonly hit?: RaceHitLook | undefined;
  /**
   * The rider's crash in a Delivery round, while one is drawn and motion is
   * not reduced — #2493: how long ago it was, which side they fall to, and
   * how far into the crash pose they are (`delivery/crash-look.ts`). The
   * realistic rider plays its file's crash clip with it, on top of the roll
   * {@link lean} already carries; the stylised rider has no clip and keeps the
   * roll. Absent on every other rider and frame, and under reduced motion,
   * which keeps #2475's still pose.
   */
  readonly crash?: RiderCrashLook | undefined;
  /**
   * How far this rider's bars are drawn turned, in radians, positive to the
   * rider's right — #2494: the fork, the front wheel and the bar turned about
   * the head tube (`bicycle.ts` §`STEERING_AXIS`) by the steer the drawn path's
   * turn asks for (`scene.ts` §`drawnSteer`), and the hands with them. Absent
   * when the bars are straight; never more than `bicycle.ts`
   * §`MAXIMUM_STEER_RADIANS` either way.
   */
  readonly steer?: number | undefined;
  /**
   * How far this rider's wheels have turned, in radians, positive forward —
   * #4944: `bicycle.ts` §`wheelAngle` of how far the bicycle has been DRAWN
   * going, so they roll on the road that passes under them. Drawn by the
   * realistic bicycle alone; the stylised one's wheels have no spokes.
   *
   * ⚠️ **Optional, and absent draws the wheels as they were built**, the UNSAFE
   * way round `check-wiring.mjs` §Limits names: `wheels-turn.test.ts` reads
   * it back off every kind of marker `sceneFrame` builds, and
   * `realistic-textures.test.ts` §"#4944" off the belt. Absent only on a
   * marker built by hand.
   */
  readonly wheelAngle?: number | undefined;
  /**
   * A lap race's bot — #1971: a `bot` marker that `scene.ts` §`raceBots`
   * placed, rather than the one pacer (#92), which is a `bot` too. Read by
   * `rider-detail.ts` §`RiderDetail` alone, which draws a race's
   * bots in the realistic world as #783 draws a room's riders: two in the
   * realistic body, the next ones as stand-ins. Absent on every other
   * marker.
   */
  readonly racer?: true | undefined;
}

/**
 * A lap-race hit effect on one frame — #1902: a ring of spray about the
 * wheels. Numbers only; how it looks is `three-renderer.ts`' choice.
 */
export interface RaceHitLook {
  /** How bright, `0` to `1`: the instance colour it is drawn in. */
  readonly glow: number;
  /** How large, as a multiple of its full size. */
  readonly scale: number;
  /** How far it is turned about the vertical, radians. */
  readonly spin: number;
}

/** One frame's worth of scene. */
export interface SceneFrame {
  readonly corridor: RoadCorridor;
  readonly camera: CameraPose;
  readonly markers: readonly RiderMarker[];
  /**
   * The ground, the sky and how far you can see — #241.
   *
   * ⚠️ **Carried on the frame rather than passed to `create`**, which keeps
   * `GameRenderer.create` taking only what a renderer needs to exist. A world
   * is a property of the route, and the frame is the object that always carries
   * the route's own answers — the corridor beside it is derived from the same
   * profile for the same reason.
   *
   * ⚠️ A `WorldStyle` added here that `three-renderer.ts` never reads passes
   * every test in the jsdom suite and changes nothing on screen — #240's named
   * defect shape for this epic. `game.browser.spec.ts` reads the drawing buffer
   * back for exactly that reason.
   */
  readonly world: WorldStyle;
  /**
   * What stands beside the road, for this stretch of it — #243.
   *
   * ⚠️ **Kinds and placements, never meshes.** The same reasoning
   * {@link RiderMarker} gives: a caller handed a mesh has already chosen a
   * rendering library, and `scatter.ts` is on the side of the seam that must
   * not name one. `three-renderer.ts` decides what a conifer looks like, and
   * #244 is the issue that makes it do so.
   *
   * ⚠️ Like {@link world}, an array added here that the renderer never reads
   * passes every jsdom test and changes nothing on screen — #240's named defect
   * shape for this epic. It **was** unread between #243, which places the
   * scenery, and #244, which draws it; `three-renderer.ts`'s `ScatterBelt` is
   * the reader, and `game.browser.spec.ts` is what says so from the drawing
   * buffer rather than from this sentence.
   */
  readonly scatter: readonly ScatterItem[];
  /**
   * The slope each of {@link scatter}'s items is drawn sheared by, one number
   * an item in that list's order — #4774: a wall, hedge or fence's rise for a
   * metre toward its front along the frame's ground (`landform.ts`
   * §`standingOnGround`, §`RunSlopes`), so each end meets its ground with its
   * uprights plumb (`three-renderer.ts` §`ScatterBelt.update`); nought for
   * everything else. Beside the list and not a field on an item:
   * `landform.ts` §`standingOnGround` says why.
   *
   * ⚠️ **Lent, as the frame's ground is**: valid until the next frame is
   * built, and longer than the list, the rest an earlier frame's. Absent on
   * a frame built by hand, whose scenery is drawn level.
   */
  readonly scatterSlopes?: ArrayLike<number>;
  /**
   * The ground either side of the road, and the hills on the horizon — #458.
   *
   * ⚠️ **It replaced a flat quad the renderer drew by itself**, so it is the
   * first time the ground has crossed this seam at all: a quad at the rider's
   * height needed nothing from the route, and a landform that follows the
   * route's own gradient needs all of it. Like {@link world} and
   * {@link scatter}, a field added here that `three-renderer.ts` never read
   * would pass every jsdom test and change nothing on screen — so
   * `game.browser.spec.ts` §"the gradient shows beside the road" reads the
   * drawing buffer back, against the flat quad as its control.
   */
  readonly terrain: TerrainFrame;
  /**
   * The streams and lakes in view, the bridges over them, and the clock their
   * ripples run on — #459.
   *
   * ⚠️ **The clock is the RIDE's** (`simulation.ts` §`GameState.elapsed`), not
   * the renderer's own, so a frame is a function of the frame and nothing
   * else: the browser gate draws the same frame twice and compares pixels, and
   * a water surface animated off `performance.now()` would make every such
   * comparison include the water moving.
   */
  readonly water: WaterFrame;
  /**
   * The start and finish gantries and the boards before them, within reach of
   * the rider, placed on the drawn road — #679 (`gantry.ts` §`linesNear`).
   * Empty everywhere else on a route, which is what makes them cost nothing
   * there. ⚠️ Since #966 BOTH worlds draw them — the stylised world the
   * gantries and barriers without lettering, so that the gates can carry
   * the wordmark (`logo-board.ts`) there too — and a reviewer who remembers
   * "only the realistic world draws them" is reading the old file.
   */
  readonly lines: readonly PlacedStand[];
  /**
   * The billboards beside the road in view — #966 (`billboards.ts`), each
   * carrying the wordmark. Counted against the rung's `structureItems`
   * before the structures are (`scene.ts`), and drawn in both worlds with the
   * gate's wordmark board, by one instanced mesh.
   */
  readonly billboards: readonly Billboard[];
  /**
   * The course dressing in view — #2389 (`course-dressing.ts`): arches over
   * the road, and banners and flags on its verges, at the boundaries between
   * settlement sites. None on a rung that draws no structures. Drawn in both
   * worlds inside the decoration belt's ONE call (`three-renderer.ts`
   * §`DecorationBelt`), on a rung that draws the holiday's decorations.
   * Absent, or empty, where none is in view.
   */
  readonly dressing?: readonly DressingPiece[] | undefined;
  /**
   * The road signs in reach — #3279 (`road-signs.ts`): a climb's, a
   * descent's, a bend's chevrons and a summit's board, placed from the route
   * and kept off the road, the side roads, the driveways and the pavements.
   * Drawn by the realistic world alone (`three-renderer.ts` §`RoadSignBelt`).
   * Absent, or empty, where none is in reach.
   */
  readonly signs?: readonly RoadSign[] | undefined;
  /**
   * The traffic lights in reach — #4365 (`traffic-lights.ts`): one at the
   * roadside before each mapped signal the route passes, on the rider's right,
   * kept off the road, the side roads and the driveways. **Scenery only**: a
   * place and a heading, never something a rider stops for, and their lamps
   * never change. Drawn by the realistic world alone, on a rung that draws
   * the optional scenery (`three-renderer.ts` §`SignalPostBelt`). Absent,
   * or empty, where none is in reach.
   */
  readonly signalPosts?: readonly SignalPost[] | undefined;
  /**
   * The village streets in view — #1535 (`streets.ts`): each village's kerbed
   * pavements, the same objects every frame while the same villages are in
   * view, drawn in both worlds by one mesh (`three-renderer.ts`
   * §`PavementBelt`). Empty away from a village. NOT counted against the
   * rung's `structureItems`: a street is one mesh, not items.
   */
  readonly streets: readonly VillageStreet[];
  /**
   * #4645: the lamp posts, benches and bins a built-in route's own file sets
   * out in view (`composed/composed-scenery.ts`), drawn with the streets' in
   * their mesh (`three-renderer.ts` §`FurnitureBelt`). The list is a frame's
   * own; the pieces in it are the same objects from frame to frame, which is
   * what the belt compares. Absent on every other ride.
   */
  readonly setOut?: readonly FurnitureItem[] | undefined;
  /**
   * The corridor's mapped footways in view — #2972 (`footway-surfaces.ts`):
   * each footway, cycleway, park path and flight of steps a ribbon on the
   * ground, off the carriageway, the side roads, the water and a village's
   * pavements (#1620), and a zebra where a mapped crossing crosses the road;
   * the same objects every frame while the same are in reach, drawn by one
   * mesh in the realistic world (`three-renderer.ts` §`FootwayBelt`). Empty
   * with no corridor, which only the realistic world is given (ADR 0054 D-6).
   */
  readonly footways: readonly FootwayPiece[];
  /**
   * The people in view — #1541 (`people.ts`): on the village streets'
   * pavements and front paths and the corridor's mapped footways, never on
   * the carriageway; all in one draw (`three-renderer.ts` §`PeopleBelt`),
   * dressed for the season the view was given (`setSeason`) — #5034. Drawn in
   * the realistic world only. Absent, or empty, where the rung draws nobody.
   */
  readonly people?: PeopleInView | undefined;
  /**
   * The other cyclists on the road — #2722 (`scenery-cyclists.ts`): oncoming
   * riders, slower riders the rider catches and faster ones who overtake,
   * each in their lane and never through the rider. Scenery only: they are
   * not {@link markers}, so nothing that reads the riders — a draft, a race,
   * the name tags — sees one. Drawn in the realistic world only, at the rung
   * that draws {@link people}, and switched off with them; placed only on a
   * free ride or a workout. Absent, or empty, everywhere else.
   */
  readonly cyclists?: readonly SceneryCyclist[] | undefined;
  /**
   * The cross streets in view — #1565 (`cross-streets.ts`): a side road a
   * short way off the route at each junction, mapped where the corridor has
   * streets and one crossroads at each procedural village, the same objects
   * every frame while the same junctions are in view, drawn in both worlds in
   * the road's own material by one mesh (`three-renderer.ts`
   * §`SideRoadBelt`). Empty away from a junction. Since #2699 each mapped
   * overpass in view's road too, after them (`overpasses.ts`): its deck's top
   * and its approaches, kept clear of the scenery as a side road is.
   */
  readonly sideRoads: readonly SideRoad[];
  /**
   * The ride's mapped buildings and where the rider is among them — #1549.
   * Absent on a ride with no corridor. Drawn only on the realistic rungs
   * (`three-renderer.ts` §`MappedBuildingBelt`), refilled only when
   * `chunk` changes; the stylised world draws none (ADR 0026 D-3's rule is
   * the arrangement, and a ride is given a corridor only in the realistic
   * world, ADR 0054 D-6).
   */
  readonly mappedBuildings?: MappedBuildingsInView;
  /**
   * The stored light of the ride's route — #4641, `light-index.ts`: which
   * files it is in. The SAME object on every frame of a ride; the realistic
   * renderer reads the files as the rider comes to them. Absent on every
   * route with none, whose light is worked out on the device (#4682).
   */
  readonly storedShade?: StoredIndex;
  /**
   * #3052, ADR 0096: an open-world ride's street names in view, each letter
   * a quad on its street's surface (`street-names.ts` §`streetNamesInView`).
   * Drawn in ONE call from one glyph atlas (`three-renderer.ts`
   * §`StreetNameBelt`); absent on every ride that names no street.
   */
  readonly streetNames?: StreetNamesInView | undefined;
  /**
   * A Delivery round's parcels in flight, the markers on the houses still on
   * the round, and its obstacles — #1814 (`delivery/in-view.ts`
   * §`deliveryInView`). Drawn in both worlds in at most three calls
   * (`three-renderer.ts` §`DeliveryBelt`), and the view builds nothing of it
   * until a frame carries one. **Absent on every ordinary ride.**
   *
   * ⚠️ **An optional field**, which is the hole `check-wiring.mjs` §Limits
   * says no gate here can see. `GameView` fills it on every frame of a ride
   * running a round (#1816), and `delivery-wiring.test.tsx` reads it back off
   * the frames a renderer was handed; the browser gate's
   * `delivery-harness.ts` hands a view one too.
   */
  readonly delivery?: DeliveryInView | undefined;
  /**
   * An ordinary ride's light and weather — #3281, the rider's choice before
   * the ride (`ride-sky.ts`): overcast, rain or dusk, drawn as a Delivery
   * level's are (`weather-look.ts`), in both worlds — a re-lighting for no
   * draw call, but for rain's falling streaks, its one call (PR #3409).
   * **Absent in clear daylight**, so a ride nobody chose a look for hands the
   * view the frame it always has. A frame carrying {@link delivery} draws the
   * round's own weather and never this one. ⚠️ Rain here keeps the haze
   * (`weather-look.ts` §`weatheredWorld`): no look shortens how far the
   * rider sees the road, and the 40 m reveal is Delivery's alone.
   */
  readonly weather?: DeliveryWeatherFrame | undefined;
  /**
   * A lap race's pick-up points and the puddles on the road — #1902
   * (`lap-race/in-view.ts` §`lapRaceInView`). Drawn with every marker's
   * {@link RiderMarker.hit} in at most three instanced calls
   * (`three-renderer.ts` §`LapRaceBelt`), whatever the count, and the view
   * builds nothing of it until a frame carries one. **Absent on every
   * ordinary ride.** The race's bots are ordinary `bot` markers, in the
   * riders' own instanced meshes (`scene.ts` §`SceneInput.raceBots`).
   */
  readonly lapRace?: LapRaceInView | undefined;
  /**
   * The golf courses and cemeteries round the camera — #2685
   * (`park-dressing.ts`): the window of park looks and the greens the
   * photographic ground paints its stripes, greens, bunkers and paths from,
   * and the headstones, walls and flags standing on this frame's ground,
   * drawn in ONE instanced call (`three-renderer.ts` §`ParkDressingBelt`).
   * Realistic world only. **Absent on every ride with no corridor**, and
   * `park-dressing.ts` §`NO_PARK_DRESSING` (empty) where none is in reach.
   *
   * ⚠️ **An optional field**, the hole `check-wiring.mjs` §Limits names:
   * `park-dressing.test.ts` reads it back off `sceneFrame`, and the renderer
   * test off the belt it fills.
   */
  readonly parkDressing?: ParkDressingInView | undefined;
  /**
   * The parked cars about the road ahead of the rider — #3278
   * (`parked-cars.ts`): on mapped houses' driveways, on shops' aprons and at
   * the kerbs of mapped side streets, each a place, a heading, a look and a
   * level of detail, drawn in
   * ONE call of their own (`three-renderer.ts` §`ParkedCarBelt`). Scenery:
   * no simulation, score or trainer reads one. Realistic world only.
   * **Absent on every ride with no corridor, and on every frame of a
   * Delivery round**, whose parked cars are its own obstacles
   * (`scene.ts` §`SceneInput.parkedCars`); `parked-cars.ts`
   * §`NO_PARKED_CARS` (empty) where none is in reach.
   *
   * ⚠️ **An optional field**, the hole `check-wiring.mjs` §Limits names:
   * `parked-cars-scene.test.ts` reads it back off `sceneFrame`, and
   * `parked-car-belt.test.ts` off the belt it fills.
   */
  readonly parkedCars?: ParkedCarsInView | undefined;
  /**
   * The cars driving on the road — #3283 (`moving-cars.ts`): oncoming in the
   * other lane and crossing ahead at a mapped crossroads, at most
   * `moving-cars.ts` §`MOVING_CARS_MAX`, nearest first, each a place, a
   * heading, a look and how far its wheels have rolled and steer. Drawn by
   * the parked cars' belt, in its one call and inside its caps
   * (`three-renderer.ts` §`ParkedCarBelt`), and since #4554 on a frame that
   * carries {@link delivery} by the Delivery belt, in its obstacles' call
   * (§`DeliveryBelt`, ADR 0114 D-4): never both. Scenery: no simulation, event,
   * score or trainer reads one. Realistic world only. **Absent on every frame
   * with none**, and on every frame `scene.ts` §`SceneInput.movingCars` rules out.
   *
   * ⚠️ **An optional field**, the hole `check-wiring.mjs` §Limits names:
   * `moving-cars-scene.test.ts` reads it back off `sceneFrame`, and
   * `parked-car-belt.test.ts` off the belt it fills.
   */
  readonly movingCars?: readonly MovingCar[] | undefined;
  /**
   * The guard rails beside the road in view — #3284 (`roadside-safety.ts`
   * §`guardRailParts`): boxes drawn as instances of the overpass box
   * (`three-renderer.ts` §`BridgeBelt`), so no mesh of their own. Realistic
   * world only. Scenery only.
   *
   * ⚠️ **An optional field**, the hole `check-wiring.mjs` §Limits names:
   * `roadside-safety.test.ts` reads it back off `sceneFrame`, and off the
   * belt it fills.
   */
  readonly guardRails?: readonly GuardRailPart[] | undefined;
  /**
   * The marker posts along the open road in view — #3284
   * (`roadside-safety.ts` §`markerPostItems`): `post` scenery items, drawn
   * after {@link scatter} in that kind's mesh. ⚠️ **Not in {@link scatter}**,
   * whose arrangement is pinned (`arrangement-unchanged.test.ts`). Realistic
   * world only. Optional, as {@link guardRails} is, and read back the same way.
   */
  readonly markerPosts?: readonly ScatterItem[] | undefined;
  /**
   * The cows and sheep grazing on the mapped meadows, grassland and farmland
   * in reach, and since #4366 on the open rural ground its land mask reads
   * where no land use is mapped, and the round bales on its mapped farmland —
   * #3286 (`field-life.ts`),
   * each a place, a heading, a pose and a level of detail, drawn in ONE call
   * of their own (`three-renderer.ts` §`FieldLifeBelt`), the bales only in
   * the late summer and autumn the view was told of ({@link GameView.setSeason}).
   * Scenery: no simulation, score or trainer reads one. Realistic world only.
   * **Absent on every ride with no corridor**, and on the realistic page with
   * its `-field-life` lever off (`scene.ts` §`SceneInput.fieldLifeOff`);
   * `field-life.ts` §`NO_FIELD_LIFE` (empty) where no field is in reach.
   *
   * ⚠️ **An optional field**, the hole `check-wiring.mjs` §Limits names:
   * `field-life-scene.test.ts` reads it back off `sceneFrame`, and
   * `field-life-belt.test.ts` off the belt it fills.
   */
  readonly fieldLife?: FieldLifeInView | undefined;
  /**
   * The tufts, flowers, fallen leaves and stones beside the road about the
   * rider — #4642 (`ground-cover.ts`), the realistic world's alone. Scenery:
   * nothing but the drawing reads it, and nothing in it tells a rider
   * anything. Absent on a frame that plans none: a rung that does not draw it
   * (`scene.ts` §`SceneInput.groundCover`).
   *
   * ⚠️ **An optional field**, the hole `check-wiring.mjs` §Limits names:
   * `ground-cover-scene.test.ts` reads it back off `sceneFrame`, and
   * `ground-cover-belt.test.ts` off the belt it fills.
   */
  readonly groundCover?: GroundCoverInView | undefined;
  /**
   * The film camera's lens, and which draws of a film frame this is — #4937
   * (`capture-film.ts`). {@link camera} is then the film camera. In the
   * capture build alone: no other reads it, and none sets it.
   */
  readonly film?: FilmFrame | undefined;
}

/** A film camera's lens — #4937. @see SceneFrame.film */
export interface FilmLens {
  /** From the top of the frame to the bottom, as three's camera takes it. */
  readonly fieldOfViewDegrees: number;
  /** How far away it is sharp, metres. */
  readonly focusMetres: number;
  /** Half the width of its opening, metres: 0 is sharp at every distance. */
  readonly apertureMetres: number;
  /** How much of the light the ride is drawn with it lets through: 1 is all of it. */
  readonly light: number;
}

/**
 * Which draws of one film frame a {@link SceneFrame} is — #4937: a film frame
 * is {@link of} draws averaged, taken across the time the shutter is open and
 * across the lens, and this is {@link draws} of them from {@link first}.
 */
export interface FilmExposure {
  readonly first: number;
  readonly draws: number;
  readonly of: number;
}

/** @see SceneFrame.film */
export interface FilmFrame {
  readonly lens: FilmLens;
  /**
   * Where the ride's own camera follows the rider: a tree still coming in ahead
   * of them does so by how far it is from there, and not from the film's camera
   * — #4983. Required: without it a tree would come in whole, or never.
   */
  readonly rider: { readonly x: number; readonly z: number };
  /** Absent, the frame is drawn once to the canvas through the lens's middle, and is no film frame. */
  readonly exposure?: FilmExposure | undefined;
}

/**
 * One lap-race piece, in the corridor's local metres, and its yaw — #1902,
 * {@link DeliveryPiece}'s shape.
 */
export interface LapRacePiece {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
}

/**
 * What {@link SceneFrame.lapRace} carries — #1902: placements, never meshes,
 * on {@link SceneFrame.scatter}'s argument.
 */
export interface LapRaceInView {
  /** Each pick-up point on the frame's road: one piece across the whole carriageway. */
  readonly pickUps: readonly LapRacePiece[];
  /** Each puddle still on the road, in the middle of its lane. */
  readonly hazards: readonly LapRacePiece[];
}

/** What {@link SceneFrame.water} carries. */
export interface WaterFrame {
  readonly surface: WaterSurface;
  /**
   * Every bridge's boxes: the streams' (#459) and, since #2661, the mapped
   * streets' that cross over or under the route (`overpasses.ts`).
   */
  readonly bridges: readonly BridgePart[];
  /** Seconds, for the ripples. */
  readonly seconds: number;
}

/**
 * Which of Delivery's obstacles — `delivery/obstacles.ts` §`ObstacleKind`,
 * restated so that nothing the view reaches imports Delivery's modules.
 * `delivery/in-view.ts` builds {@link DeliveryInView} from
 * the roster, so a kind added there and not here does not typecheck. A car
 * pulling out (#2364) is drawn as a parked car's body with, since #2506, a
 * hazard marker overhead and lit amber indicators of its own, so that it
 * reads apart from a parked car (`three-renderer.ts` §`obstacleShape`). A
 * slow car ahead (#4556) is drawn as the car pulling out is, its lights its own.
 */
export type DeliveryObstacleKind =
  | 'bin'
  | 'trolley'
  | 'cone'
  | 'parked-car'
  | 'dog'
  | 'car-pulling-out'
  | 'oncoming-rider'
  | 'slow-car';

/** One Delivery piece, in the corridor's local metres, and its yaw: three's, so its own `+z` faces `yaw`. */
export interface DeliveryPiece {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
}

/** An obstacle, and which of the roster it is. */
export interface DeliveryObstaclePiece extends DeliveryPiece {
  readonly kind: DeliveryObstacleKind;
  /**
   * Which of the round's obstacles it is, its place in the round's list, the
   * same for the whole ride — #2362: the view picks a parked car's paint from
   * it, so a car keeps its colour. Absent, the first paint.
   */
  readonly index?: number;
  /**
   * How a car is moving this frame — #2540: what its wheels, body and
   * indicators show in the realistic world, which draws Kenney's car with its
   * wheels apart (`three-renderer.ts` §`deliveryCarPose`). Absent, as for
   * every parked car, nothing on it moves. Read for a car only.
   */
  readonly car?: DeliveryCarMotion;
  /**
   * How far a dog has run since it was set going, in metres — #3288: what the
   * realistic world's dog trots through (`three-renderer.ts`
   * §`deliveryDogPose`). It stops growing when the dog stops. Absent, as for
   * every other kind, nothing on it moves. Read for a dog only, and by the
   * drawing alone: nothing collides with it or scores by it.
   */
  readonly ranMetres?: number;
}

/**
 * How a car among Delivery's obstacles is moving — #2540. Numbers in the
 * car's own terms; the view turns them into a pose and nothing else reads
 * them. The car pulling out (#2364, #2506) hands one, and the slow car ahead
 * (#4556).
 */
export interface DeliveryCarMotion {
  /** How far it has moved since it was set going, in metres: its wheels roll through this. */
  readonly travelledMetres: number;
  /** Its speed, in metres a second: with its steer, how far its body leans. */
  readonly speedMetresPerSecond: number;
  /** Its front wheels' angle, in radians, positive to the car's own left. */
  readonly steerRadians: number;
  /** How hard it is braking, `0` to `1`: its nose dips. */
  readonly braking: number;
  /**
   * Which indicator is on, if any: `'both'` is hazard lights, the two together
   * — #4556, the slow car ahead's (ADR 0114 D-10.4).
   */
  readonly indicator?: 'left' | 'right' | 'both';
  /**
   * How long the indicator has been on, in seconds: it flashes from then.
   * Absent, an indicator that is on is lit steadily — what a frame hands
   * under `prefers-reduced-motion`, as the lap race's hit effect is steady.
   */
  readonly indicatorSeconds?: number;
}

/**
 * What {@link SceneFrame.delivery} carries — #1814: one Delivery frame's
 * pieces, placed by `delivery/in-view.ts` §`deliveryInView`. Placements and
 * kinds, never meshes, on {@link SceneFrame.scatter}'s argument.
 */
export interface DeliveryInView {
  readonly parcels: readonly DeliveryPiece[];
  readonly markers: readonly DeliveryMarkerPiece[];
  readonly obstacles: readonly DeliveryObstaclePiece[];
  /** A level's rain and dusk (#2366), for the drawing only. Absent, clear daylight. */
  readonly weather?: DeliveryWeatherFrame;
}

/**
 * A Delivery level's weather and light, as the view draws them — #2366, ADR
 * 0065 D-10.4: falling rain in one call, unless the rider asked for reduced
 * motion, and a dimmer light at dusk, which costs no call.
 */
export interface DeliveryWeatherFrame {
  readonly rain: boolean;
  readonly dusk: boolean;
  /**
   * #3281: a grey sky and a duller sun with no rain — an ordinary ride's
   * look (`ride-sky.ts`); no level file states it. Absent, not overcast.
   */
  readonly overcast?: boolean;
}

/**
 * Which marker a house wears — #2365: a doorstep's, a mailbox's at the kerb,
 * or a house that must not get a parcel's. Told apart by shape, never by
 * colour alone (ADR 0065 D-10.5). Since #2577 also where a parcel came down,
 * for a moment: `'delivered'` on the house it reached, `'missed'` where it fell
 * short or on a house that must not get one (`delivery/in-view.ts`).
 */
export type DeliveryMarkerKind = 'house' | 'mailbox' | 'no-delivery' | 'delivered' | 'missed';

/** A house's marker, and which (#2365). Absent, a doorstep's. */
export interface DeliveryMarkerPiece extends DeliveryPiece {
  readonly kind?: DeliveryMarkerKind;
}

/** What {@link SceneFrame.terrain} carries. */
export interface TerrainFrame {
  readonly mesh: TerrainMesh;
  readonly horizon: HorizonRelief;
  /**
   * Each mapped overpass in view's embankment — #2699 (`overpasses.ts`): the
   * banks its approaches stand on, drawn by `three-renderer.ts`
   * §`TerrainBelt` in the ground's own material, the same objects every frame
   * while the same overpasses are in view. Empty away from one, and with no
   * map data.
   */
  readonly embankments: readonly Embankment[];
}

/** A live 3D view. Created by a {@link GameRenderer}, destroyed by its owner. */
export interface GameView {
  /** Draw one frame. Called by the host's loop; never drives the simulation. */
  render(frame: SceneFrame): void;
  /**
   * Draw the ride's FIRST frame where nobody sees it, and settle once the GPU
   * has finished — #547. Everything a first frame pays for (its programs, the
   * shadow pass's depth programs, every buffer's first upload, a driver's
   * first-draw work) is paid here instead.
   *
   * ⚠️ **The host draws no world until this has settled**, and that is the
   * whole of the fix for Part T's start-of-ride stall: on the Pixel Tablet the
   * first seconds of a ride with the shadow map had a GPU 99th percentile of
   * 4 950 ms, because all of that happened inside the first `render`. The
   * frame is consumed before this returns, like {@link render}'s, because its
   * arrays are lent; nothing here blocks the main thread, so the HUD, the
   * simulation and the trainer's gradient keep running meanwhile.
   *
   * ⚠️ **Never rejects.** A warm-up that fails leaves the first frame to pay,
   * which is what every first frame did before #547; a view with no context
   * settles at once. Required rather than optional, on
   * {@link RiderMarker.crankAngle}'s reasoning: an optional member nobody
   * supplies is green in every gate here.
   */
  prepare(frame: SceneFrame): Promise<void>;
  /** Apply a new quality level. @see QualitySettings */
  setQuality(settings: QualitySettings): void;
  /**
   * Dress the rider in the kit colour they chose — #623's second half. The
   * pacer and the ghost are not dressed by it; the view keeps what it was last
   * told for every frame after, in whichever world it draws.
   *
   * ⚠️ **A palette KEY, never a colour**, so nothing that is not a palette
   * colour can reach a shader; the renderer maps it through `bicycle.ts`
   * §`riderKitFor`, which draws `undefined` (a rider who never chose) and
   * anything it does not recognise as the house kit. Required rather than optional, on {@link RiderMarker.crankAngle}'s
   * reasoning; `GameView.test.tsx` §"#623" reads what a view was handed.
   */
  setRiderKit(chosen: KitColour | undefined): void;
  /**
   * The ride's season — #1622: the holiday on the RIDER's local day at ride
   * start, and the ROUTE's seasonal nature (`season.ts`). Told once when a live
   * ride starts and held for the ride; a view built later in the ride is told
   * the same answer, never a fresh read of the clock. #1623 to #1627 draw from
   * what the view holds. Required, on {@link RiderMarker.crankAngle}'s
   * reasoning.
   */
  setSeason(season: Season): void;
  /** Tell the renderer the canvas changed size. */
  resize(widthCssPixels: number, heightCssPixels: number): void;
  /**
   * Release the GL context and every buffer.
   *
   * `'kept'` — #4736: every buffer, and **not** the context, for a view that
   * failed while a ride was held on its loading screen, when another is
   * built on the same canvas straight after. A canvas has one context for
   * its life: the view built on one whose context was released has none
   * ({@link hasContext}) and the ride runs on a blank stage. Only where the
   * next view follows at once; a context kept on a canvas nobody draws to is
   * one of the handful a browser allows.
   */
  destroy(context?: 'kept'): void;
  /**
   * Whether a real drawing context was obtained.
   *
   * ⚠️ `false` is not an error and must not throw: WebGL can be unavailable for
   * ordinary reasons — a browser with it disabled, a device out of GPU memory, a
   * context lost and not yet restored. #94's HUD is a DOM overlay and stays
   * useful with no world behind it, so the ride screen degrades to a HUD-only
   * view rather than failing. `degradation.a11y.test.tsx` makes the same
   * argument for a chart that throws.
   */
  readonly hasContext: boolean;
  /**
   * Which world the view draws now — #3175: `three-renderer.ts`
   * §`drawnWorld`, read by a capture ride, which tells the capture tool so it
   * shoots no frame drawn in the stylised world, and by every ride with a
   * rider's name to hang over their head (#5018, `name-tags.ts`).
   *
   * Optional, unlike its neighbours, and a view without it is read as
   * `'stylised'`: a capture refuses every frame of such a view, so the member
   * nobody supplies fails rather than passes.
   */
  readonly drawnWorld?: QualitySettings['world'] | undefined;
  /**
   * #4937, the capture build's alone, and optional for {@link drawnWorld}'s
   * reason. How many trees, bushes, walls and posts the near plane would have
   * cut on the last film frame, which are left out of it: a film camera with
   * any is inside one. `undefined` where no film camera drew.
   */
  readonly filmCut?: number | undefined;
  /**
   * #4937: the film frame the last {@link FilmExposure} finished, as rows of
   * red, green and blue from the top left, 16 bits each, least first (what
   * `ffmpeg` calls `rgb48le`); `undefined` until every draw of one is in.
   */
  readonly negative?: (() => Uint8Array | undefined) | undefined;
}

/** Creates views. The one thing `three-renderer.ts` exports. */
export interface GameRenderer {
  create(canvas: HTMLCanvasElement, settings: QualitySettings): GameView;
  /**
   * {@link create}, a part at a time and each part in a task of its own —
   * #4709. For a ride held on its loading screen (`realistic-start.ts`),
   * whose view took one task of 800 ms to build on a desktop slowed six
   * times, most of it the realistic world's belts, with nothing painted and
   * no press answered meanwhile. The view it settles with is the view
   * `create` would have built, and is not handed over until it is whole.
   *
   * `stopped` is asked between parts: once it answers true nothing more is
   * built, what was built is destroyed, and this settles with `undefined`.
   *
   * `wanted` is the rung the ride is on now, asked between parts too — #4736.
   * Once it asks for another world than `settings` does (the rider pressed
   * *Start in the simple world* while the view was built), the parts of
   * `settings`' world that are left are not built, and the view is handed
   * over on the rung `wanted` answered. A renderer that does not ask builds
   * every part, and `GameView` puts the view on its rung afterwards.
   *
   * ⚠️ **It rejects with no view left behind** — #4736: a part that throws
   * has what was built destroyed first, because `GameView` then builds a view
   * in one go on the same canvas. Destroyed with the canvas's context kept
   * ({@link GameView.destroy}), or that view would have none.
   *
   * ⚠️ **One failure does leave something**: the view's own constructor, the
   * part before every other (#4791). Where it throws there is no view to
   * destroy, so the three renderer it had made stays on the canvas, holding
   * what it had put on the context until the canvas goes. The view built next
   * is given that same context and draws on it, as every ride whose build
   * failed did until #4736. A browser with no context to give is not that
   * case: the constructor takes it, and answers with a view that has none.
   *
   * ⚠️ **Optional**, unlike {@link loadRealisticWorld}: a renderer without it
   * is built by `create` in one task, which is slower and never wrong, and a
   * hundred test renderers need no part-built view. So a `threeGameRenderer`
   * that stopped offering it is GREEN in `check:wiring`;
   * `realistic-textures.test.ts` §"#4709" is what goes red.
   *
   * ⚠️ **A renderer that wraps {@link create} wraps this too**, or a held
   * ride's view passes the wrapper by: `browser/open-world-harness.tsx`
   * spread the product's renderer over its own `create`, never saw the view,
   * and waited a minute for a frame.
   */
  createInParts?(
    canvas: HTMLCanvasElement,
    settings: QualitySettings,
    stopped: () => boolean,
    wanted?: () => QualitySettings,
  ): Promise<GameView | undefined>;
  /**
   * Loads the realistic world, all of it or none of it — #475, ADR 0026 D-7.
   *
   * Asked only for a ride whose rider chose the realistic world
   * (`world-preference.ts`), which is what keeps the realistic set out of every
   * other visit's download. A view already built is not told: the caller hands
   * it a realistic rung afterwards, and a view draws the realistic world only
   * once one is loaded (`three-renderer.ts` §`#applyWorld`). An outcome that
   * did not load is D-7's fallback, and `realistic-assets.ts`
   * §`realisticWorldNotice` is what the rider is told.
   *
   * ⚠️ **Asked once per RIDE, answered once per VISIT**: a world already
   * loaded is answered `{ loaded: true }` at once and a load in flight is
   * joined, because the world outlives the view and a reload would release it
   * under one (`three-renderer.ts` §`loadRealisticWorldOnce`).
   *
   * ⚠️ **Required rather than optional**, on `RiderMarker.crankAngle`'s
   * reasoning: an optional member nobody supplies is green in every gate here,
   * and a renderer that could not load the world would then offer a rider a
   * choice that silently did nothing.
   *
   * @param signal #4375: aborted when this ride stops waiting — the rider left
   *   the loading screen. Once no ride waits, the load's requests still in
   *   flight are aborted and nothing of it is kept. A caller with no signal
   *   waits for the load to end.
   * @param paint #5046: the paint the rider chose for their bicycle, which the
   *   world wears once this answers, whether it loaded now or for an earlier
   *   ride. `undefined`, and anything that is no paint's key, is the default.
   */
  loadRealisticWorld(signal?: AbortSignal, paint?: BicyclePaint): Promise<RealisticWorldOutcome>;
}
