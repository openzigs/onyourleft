// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Turning a simulated ride into a frame the renderer can draw.
 *
 * Pure, and deliberately so: this is where the rider, the bot (#92) and the
 * ghost (#93) are placed on the road, and every one of those placements is
 * arithmetic that jsdom can check. What is left for `three-renderer.ts` is only
 * turning the result into pixels.
 *
 * ⚠️ **One exception, and it is the caller's** (#4363): a ride's moving cars
 * beside the pacer or a group are remembered from frame to frame — a car
 * hidden from somebody's way stays hidden, a crossing under way ends as it
 * began — in the {@link MovingCarMemory} the caller hands in
 * ({@link SceneInput.movingCarMemory}). No module state holds any of it, so
 * a frame depends on no other caller's frames, and a frame handed none is a
 * function of its input alone.
 *
 * ⚠️ **The three markers are placed here and told apart in the renderer.** This
 * file decides *where* each is; `three-renderer.ts` decides what each looks
 * like. #93's third criterion — that a rider glancing at a bar-mounted phone
 * can tell them apart instantly — needs both halves, and splitting them this
 * way means neither can be satisfied by accident.
 *
 * ⚠️ **This paragraph used to say the renderer gives each "a different shape as
 * well as a different colour", and since #368 it does not** — all three are
 * bicycles and colour is what tells them apart. `bicycle.ts` carries the
 * replaced argument and `three-renderer.ts` §`RIDER_TINTS` carries the
 * replacement.
 */

import type { RiderBody, UnitSystem } from '@onyourleft/store';

import {
  billboardsAt,
  clearOfBillboards,
  footprintsMeet,
  nearestBillboards,
  type Billboard,
} from './billboards';
import { isBuiltKind } from './buildings';
import {
  clearOfDressing,
  courseDressingAt,
  dressingClearOf,
  nearestDressing,
  type DressingPiece,
} from './course-dressing';
import type { FootprintPlan } from './footprint-buildings';
import { lineStands, linesNear, type PlacedStand } from './gantry';
import { clearOfTheRoadOn, drawnPastTheFinish } from './past-the-finish';
import {
  distanceOnRoute,
  ghostDistanceAt,
  ghostHasFinished,
  gradeAt,
  metres,
  seconds,
  type GhostTrack,
} from '@onyourleft/domain';

import {
  BICYCLE_FRONT_METRES,
  BICYCLE_LENGTH_METRES,
  RIDER_HALF_WIDTH_METRES,
  bicycleRoll,
  drawnCrankAngle,
  heldCrankAngle,
  pedallingShare,
  simulatedCrankAngle,
  steerAngle,
  wheelAngle,
  type RiderRoll,
} from './bicycle';
import { STANDARD_GRAVITY_METRES_PER_SECOND_SQUARED } from '@onyourleft/physics';
import {
  countrysideWithout,
  NO_LAND_CLASS,
  type Countryside,
  type CountrysideLever,
  type LandClassMask,
} from './land-class';
import {
  ROAD_CLEARANCE_METRES,
  groundHeightReader,
  horizonRelief,
  standingOnGround,
  terrainCorridor,
  terrainHeightAt,
  type GroundedFootprint,
  type RunSlopes,
  type TerrainMesh,
} from './landform';
import { poolsInView } from './mapped-pools';
import { easedPlace, MAX_LAG_METRES, steadyTurnSpeed, type EasedPlace } from './bend-easing';
import {
  crashBodyShare,
  crashedRoll,
  crashHeldShare,
  crashRebound,
  type CrashSide,
} from './delivery/crash-look';
import {
  BOT_TURN_SPEED_FLOOR,
  LANE_CHANGE_TURN_SPEED_FLOOR,
  laneChangeLean,
  laneChangeRate,
} from './lane-change-lean';
import { CAMERA_BEHIND_METRES, CAMERA_TARGET_AHEAD_METRES } from './camera';
import type {
  CameraPose,
  RaceHitLook,
  RiderMarker,
  RidingInputs,
  SceneFrame,
  WaterFrame,
} from './port';
import {
  NATURAL_SCATTER_SHARE,
  plantedInBudget,
  sameOrigin,
  SCATTER_KINDS,
  SCATTER_MAX_ITEMS,
  SCATTER_WAY_REACH_METRES,
  scatterAt,
  scatterSeed,
  type PlantedRoad,
  type ScatterItem,
  type ScatterWay,
  type SceneryKind,
  type StructureKind,
  type WaysOutPlacing,
} from './scatter';
import { FOLIAGE_SWAY_METRES } from './foliage-light';
import { sceneryPlanRadius, sceneryReach } from './near-field';
import { drawnScale, leanShift } from './scenery-plan';
import {
  gradeCrossingsAt,
  mappedGradeCrossings,
  NO_CROSSINGS_IN_VIEW,
  crossingPartsOutside,
  underpassWalls,
  type CrossingsInView,
} from './overpasses';
import {
  LINE_LIMIT_METRES,
  MAXIMUM_LEAN_RADIANS,
  leanAt,
  lineOffsetAt,
  lineSlopeAt,
  racingLine,
  ROAD_SIDE,
  type RacingLine,
} from './racing-line';
import { ghostClock, type GameState } from './simulation';
import {
  drawnLine,
  drawnLineAt,
  drawnPlaceOf,
  isDrawnLine,
  type DrawnLine,
  type DrawnPoint,
} from './drawn-line';
import { GROUP_TURN_REACH_METRES, groupTurnPlace, type GroupTurnPlace } from './group-turn';
import {
  ROAD_WIDTH_METRES,
  corridorOrigin,
  BEND_SMOOTHING_METRES,
  drawnRoadFrame,
  drawnRoadPosition,
  localGroundPosition,
  riddenRoad,
  roadHeadingAt,
  roadCorridor,
  VIEW_AHEAD_METRES,
  type CorridorOrigin,
  type CorridorPoint,
  type RoadCorridor,
} from './terrain';
import { turningPlacesAt } from './turning-place';
import { turnaroundNear, turningPlaceTurns } from './turnarounds';
import {
  BOUNDARY_KINDS,
  BOUNDARY_RUNS,
  NO_MAPPED_TOWN,
  STRUCTURE_FOOTPRINTS,
  STRUCTURE_MAX_ITEMS,
  clearOfBuildings,
  clearOfSettlements,
  footingOnWay,
  groundedFootprintOf,
  plotOnRoad,
  structureClearance,
  structuresAt,
  structuresOnWay,
  structuresWithin,
  urbanOfTown,
  type MappedTown,
  type SettlementFootprint,
  type StructuresOnWay,
} from './settlements';
import {
  armsOnTheDrawnRoad,
  boardsClearOfSideRoads,
  clearOfSideRoads,
  levelCrossings,
  mappedJunctions,
  mappedTracks,
  onSideRoad,
  SIDE_ROAD_SCENERY_MARGIN_METRES,
  sideRoadClearance,
  sideRoadsAt,
  joinedJunctions,
  type JunctionScan,
  type SideRoad,
} from './cross-streets';
import {
  footwayGround,
  FOOTWAY_DRAW_METRES,
  footwaysInView,
  NO_FOOTWAY_GROUND,
  NO_FOOTWAYS,
  type FootwayGround,
} from './footway-surfaces';
import { NO_PAVEMENT_DATA, pavementSides, type PavementSides } from './footways';
import {
  NO_RIDDEN_SPANS,
  riddenSpanParts,
  riddenSpans,
  routeBridgeSpans,
  sideDeckParts,
  withSpanParapets,
  type RiddenSpan,
} from './mapped-spans';
import {
  drawnStreetGround,
  layOnDrawnGround,
  NEARBY_STREET_LIFT_METRES,
  nearbyStreets,
  nearbyStreetsAt,
  NO_NEARBY_STREETS,
  routeGround,
  type NearbyStreets,
  type NearbyStreetScan,
} from './nearby-streets';
import { railTrack, railTrackAt } from './rail-track';
import { TURNED_OFF_REACH_METRES, wayRoads, type WayReached } from './way-roads';
import { courseJunctionsTurned } from './course-junctions';
import { junctionSurfacesAt, type JunctionSurface, type TurnedJunction } from './junction-surface';
import { standsOnPavement, streetTreeAlong, streetTreesAt } from './street-trees';
import { townTreesAt } from './town-trees';
import { clearOfWalkedGround, distanceToStreetPaving, type WalkedGround } from './walked-ground';
import { streetNamesInView, type RouteLabelRoad, type StreetNameLabel } from './street-names';
import { BILLBOARD_FOOTPRINT } from './logo-board';
import { lotGardensOf } from './lot-gardens';
import {
  NO_PEOPLE,
  PEOPLE_FAR_METRES,
  besideSideRoads,
  clearOfPavements,
  footwayWalks,
  groundOf,
  peopleAt,
  streetWalks,
  vergeWalks,
  type PeopleInView,
  type Person,
} from './people';
import { APRON } from './shop-aprons';
import { benchSitters, gantrySpectators, shopStanders, stillPeopleAt } from './still-people';
import { parkDressingInView, type ParkDressingInView } from './park-dressing';
import {
  NO_PARKED_CARS,
  PARKED_CAR_AHEAD_METRES,
  PARKED_CAR_CELL_METRES,
  parkedCarsAt,
  parkedCarsSeenFrom,
  parkedCarsStoodAsBefore,
  type ParkedCarsInView,
} from './parked-cars';
import {
  FIELD_LIFE_AHEAD_METRES,
  FIELD_LIFE_CELL_METRES,
  NO_FIELD_LIFE,
  fieldLifeAt,
  type FieldLife,
  type FieldLifeInView,
} from './field-life';
import { fieldAnimalPlace } from './field-life-motion';
import {
  NO_COVER,
  coverChunk,
  coverChunkAt,
  coverChunksAbout,
  coverList,
  type CoverBoundaryFoot,
  type CoverChunk,
  type CoverGround,
  type CoverList,
  type GroundCoverInView,
} from './ground-cover';
import { laidAlongTheGround } from './park-fields';
import { distanceToDrawnRoad, nearestOnDrawnRoad } from './road-grid';
import { nearestSigns, roadSignsAt, signsClearOf } from './road-signs';
import { nearestTrafficLights, trafficLightsAt, trafficLightsClearOf } from './traffic-lights';
import { somethingJoinsAt, wallGaps } from './parapet-mouths';
import { inNorthAmerica } from './field-boundaries';
import {
  roadsideInView,
  wallsClearOfRails,
  wallsOutside,
  type ParapetSpan,
} from './roadside-safety';
import { routeOf, sceneryAnchor } from './scenery-anchor';
import {
  houseFloors,
  settledHeightAt,
  settleHousesAhead,
  settlePastTheFinish,
} from './settled-ground';
import {
  CITY_PAVEMENT_WIDTH_METRES,
  cityPavementOn,
  onCutTail,
  onTheDrawnRoad,
  streetsAt,
  withoutEmptyPlots,
  withoutTails,
  type VillageStreet,
} from './streets';
import {
  inWater,
  bridgeParts,
  bridgePiers,
  bridgeSpans,
  MAXIMUM_BRIDGE_PARTS,
  onOpenWater,
  waterSurface,
  waterways,
  type BridgePart,
  type Waterways,
} from './waterways';
import { NO_WALL_GAPS } from './wall-gaps';
import { worldStyle } from './world';
import type { WorldCorridor } from './world-data/corridor';
import type { StoredIndex } from './light-file';
import {
  COMPOSED_COVER_METRES,
  COMPOSED_FURNITURE_METRES,
  composedInView,
  coveredBy,
  coversAll,
  coversAny,
  openLand,
} from './composed/composed-scenery';
import type { Composition } from './composed/composition-file';
import {
  clearOfDriveways,
  clearOfMappedBuildings,
  MAPPED_AHEAD_STEP_METRES,
  mappedChunk,
  type MappedBuildings,
  type MappedBuildingsInView,
} from './mapped-buildings';
import { MAPPED_RANKED_AHEAD_METRES, REALISTIC_NEAR_MESHES } from './realistic-budget';
import {
  clearLateral,
  cyclistLook,
  cyclistsInReach,
  townAt,
  type CyclistInReach,
  type SceneryCyclist,
} from './scenery-cyclists';
import { NO_URBAN_CLASS, type UrbanClassMap } from './urban-class';
import {
  crossingCarsInReach,
  movingCarsClearOf,
  movingCarTouches,
  secondsToPassOncoming,
  CROSSING_CAR_PACE,
  CROSSING_REACH_METRES,
  JUNCTION_CLEAR_METRES,
  MOVING_CAR_DRAW_METRES,
  MOVING_CAR_LANE_METRES,
  MOVING_CARS_MAX,
  oncomingCarsInReach,
  oncomingCarWillMeet,
  trafficSettingAt,
  type CrossingInReach,
  type OncomingCar,
  type OncomingInReach,
  type TrafficSettingAt,
} from './moving-cars';
import type { MovingCar } from './moving-car-frame';
import type { TownAt } from './scenery-cyclists';
import { positionAt, type GeographicPosition, type RouteProfile } from '@onyourleft/domain';

/** One junction of an open-world ride. @see SceneInput.junctionsSeen */
export interface JunctionSeen {
  /** Its ride distance. */
  readonly distance: number;
  /** Where it is. */
  readonly position: GeographicPosition;
}

/** A junction where an open-world ride's route turns off the road it came along. @see SceneInput.turnedOff */
export interface TurnedOffRoad {
  /** Its ride distance. */
  readonly junction: number;
  /** The way the route would have taken there: the road turned off, on past the junction. */
  readonly way: ScatterWay;
}

/** Everything a frame needs beyond the rider's own state. */
export interface SceneInput {
  /**
   * How far behind the rider the road, and what stands along it, is built and kept —
   * #4937: a film shot's that looks back (`capture-film.ts`), in the capture
   * build alone. Absent on every other ride: `terrain.ts` §`VIEW_BEHIND_METRES`.
   */
  readonly behindMetres?: number | undefined;
  readonly profile: RouteProfile;
  /**
   * The rider's units, for the board before a line — #679. Absent is metric,
   * for `riderDistance`'s reason (the harness and `atStartLine` build frames
   * with no rider behind them); `GameView` supplies the rider's own, and
   * `GameView.test.tsx` §"#679" reads that it does.
   */
  readonly units?: UnitSystem | undefined;
  readonly origin: CorridorOrigin;
  readonly state: GameState;
  /**
   * Where to draw the rider this frame, if not where the last step left them.
   *
   * ⚠️ **The whole of #323's seam on this side, and it is optional for one
   * reason only**: `atStartLine` and the browser harness build frames from a
   * state with no simulation behind it at all, and there is nothing for them
   * to interpolate. The ride screen supplies it on every frame, from
   * `GameSimulation.drawnAt`, and `GameView.test.tsx` fails if it stops —
   * `check-wiring.mjs` §Limits is explicit that an optional field nobody
   * supplies is a hole this repository's gates cannot see, so the guard is a
   * test that reads what the renderer was handed.
   *
   * Absent means "where the newest completed step left them", which is what
   * every frame drew before #323 and is what made the world step.
   */
  readonly riderDistance?: number | undefined;
  /**
   * Where to draw the bot — its odometer, from `@onyourleft/physics`'s
   * `advanceBot`, or a blend of its last two (#323). Optional; absent means
   * there is no bot.
   */
  readonly botDistance?: number | undefined;
  /** The rider's own previous attempt, when they chose to race one. Optional. */
  readonly ghost?: GhostTrack | undefined;
  /**
   * Which body the rider chose (#2839), undefaulted: the rider's own marker
   * and their ghost's — their own earlier ride — carry it, and a renderer
   * draws an absent one as the default. @see RiderMarker.body
   */
  readonly riderBody?: RiderBody | undefined;
  /** The pacer's body, seeded for the ride (#2839, `rider-body.ts`). @see RiderMarker.body */
  readonly botBody?: RiderBody | undefined;
  /**
   * The route's corridor of map features, fixed when the ride started — #1539,
   * ADR 0054. Absent on every ride with none: the stylised world, map tiles
   * off, no archive, offline with nothing kept, or a read still running at
   * the press.
   *
   * Read here twice since #1546 and #1551. #1546 reads it through
   * {@link landClass}, built from it once at the press; since #1551 the
   * village streets read its footways: a pavement stands on the side a
   * sidewalk is mapped on, where the corridor was read (`footways.ts`
   * §`pavementSides`). #1540 places buildings from it (ADR 0054 D-5).
   * `world-data/corridor-wiring.test.tsx` reads it back off the input
   * `sceneFrame` was handed, which is the guard an optional field nobody
   * supplies needs (`check-wiring.mjs` §Limits).
   */
  readonly worldCorridor?: WorldCorridor | undefined;
  /**
   * What the ground is where {@link worldCorridor} read map data — #1546,
   * `land-class.ts`, built from it ONCE, at the press, by `GameView`. Every
   * placement rule reads it: no procedural site on mapped land, and no tree,
   * shrub, rock or field boundary on mapped built-up land or water.
   *
   * Absent is {@link NO_LAND_CLASS}, today's world — every ride with no
   * corridor, and the browser gate's `-landclass` control.
   * `world-data/corridor-wiring.test.tsx` reads it back off the input.
   */
  readonly landClass?: LandClassMask | undefined;
  /**
   * The buildings planned from {@link worldCorridor}'s footprints — #1540's
   * plans, indexed by `mapped-buildings.ts` §`mappedBuildingsOf` — built ONCE,
   * at the press, by `GameView`, as {@link landClass} is. #1549: each frame
   * carries them on to the renderer with the rider's chunk
   * (`SceneFrame.mappedBuildings`), and no tree, shrub or rock stands on their
   * ground.
   *
   * Absent on every ride with no corridor, which is today's world.
   * `world-data/corridor-wiring.test.tsx` reads it back off the input.
   */
  readonly mappedBuildings?: MappedBuildings | undefined;
  /** #4641: the stored light of the ride's route, carried on to the renderer. @see port.ts §SceneFrame.storedShade */
  readonly storedShade?: StoredIndex | undefined;
  /**
   * #4645: what is planted and set out by eye beside a built-in route
   * (`composed/composition-file.ts`): its rows stood beside the road, and the
   * generated trees, shrubs, rocks and posts left out where it covers. Absent
   * on every other ride. `composed/composition-wiring.test.tsx` reads it back
   * off what `GameView` asked `sceneFrame` for.
   */
  readonly composition?: Composition | undefined;
  /**
   * #2902: in an open-world ride, the ways on from the next junction the route
   * does not take (`open-world/road.ts` §`OpenWorldRoad.branchesAhead`), `x, z`
   * pairs with a `NaN` pair between ways. A refill ranks the mapped buildings
   * by the nearest of the road ahead AND these, so 60 m before a junction the
   * belt holds the buildings of the street the rider has not chosen as well as
   * those of the one they are on. Absent on every other ride: ranked by the
   * road ahead alone, as since #2429.
   */
  readonly mappedBranches?: Float32Array | undefined;
  /**
   * #3052, ADR 0096: an open-world ride's street names, where to paint each
   * (`street-names.ts` §`streetNameLabels`, from the session's street graph),
   * in the frame's local metres. The scene draws the nearest on their
   * streets' surfaces ({@link SceneFrame.streetNames}). Absent on every other
   * ride, which names no street.
   */
  readonly streetNames?: readonly StreetNameLabel[] | undefined;
  /**
   * #3051: in an open-world ride, the ways out of the junctions in view that
   * the route does not take (`open-world/road.ts` §`OpenWorldRoad.waysOut`),
   * each as the view the route would hand out were it taken. The scenery is
   * placed along each as it is along the road, under the same budgets, so a
   * junction choice replaces nothing that stands past the junction: it swaps
   * which view is the road and which a way out. Since #3095 so are the
   * villages' streets and crossroads, the billboards, the people on those
   * streets and the other cyclists ({@link waysReached}). Absent on every
   * other ride.
   *
   * ⚠️ Optional the unsafe way round, like {@link drawnPath}: a `GameView`
   * that stopped handing it over would compile, and every press would again
   * move the scenery past the junction from one street to another on that
   * frame. `open-world/junction-corner.test.tsx` reads it back off the frames
   * the renderer was handed.
   */
  readonly waysOut?: readonly ScatterWay[] | undefined;
  /**
   * #3095: in an open-world ride, every junction the ride has seen on the
   * road and along its ways out (`open-world/road.ts`
   * §`OpenWorldRoad.junctionsSeen`), at its ride distance. A village's street
   * that reaches across one is laid in pieces either side of it, so the
   * piece past it is the same along the road and along every way out
   * ({@link waysOut}). Seen 2 km ahead and kept 1 km behind, so the pieces of
   * a street in view never change as the ride goes. Absent on every other
   * ride, which cuts no street.
   *
   * ⚠️ Optional the unsafe way round, like {@link waysOut}: with it gone a
   * village's street past a junction is whole on the road and in pieces on
   * no way, and a press re-lays it. `open-world/junction-corner.test.tsx`
   * reads the pavements back off the renderer's frames through a press.
   */
  readonly junctionsSeen?: readonly JunctionSeen[] | undefined;
  /**
   * #3123: in an open-world ride, each junction near the rider where the
   * route turns off the road it came along (`open-world/road.ts`
   * §`OpenWorldRoad.turnedOff`), at its ride distance, with the way the
   * route would have taken there. Once the rider has passed one, the road
   * turned off is drawn on past the junction along that way and back from
   * it along the road, to `open-world/road.ts` §`TURNED_OFF_REACH_METRES`
   * each way, wherever nothing else draws it (`way-roads.ts`): the road
   * the frame draws stops `terrain.ts` §`VIEW_BEHIND_METRES` behind the
   * rider, and a way out is handed on no further behind. Absent on every
   * other ride.
   *
   * ⚠️ Optional the unsafe way round, like {@link waysOut}: with it gone the
   * road turned off is cut off at the junction again.
   * `open-world/turned-off-road.test.tsx` reads it back off the frames the
   * renderer was handed.
   */
  readonly turnedOff?: readonly TurnedOffRoad[] | undefined;
  /**
   * #3133: in an open-world ride, each junction near the rider that the
   * route turns through, chosen or not (`open-world/road.ts`
   * §`OpenWorldRoad.junctionsTurned`), with every way on from it the route
   * does not take. Each in view is drawn as the streets meeting there, each
   * arm to its own width, joined at a surface with rounded corners, and the
   * road's edge lines and centre line stop at its mouths
   * (`junction-surface.ts`). Absent on every other ride. A course ride with
   * map data leaves it absent and has its own found from
   * {@link worldCorridor}'s streets (`course-junctions.ts`, #4364).
   *
   * ⚠️ Optional the unsafe way round, like {@link waysOut}: with it gone a
   * junction turned through is one road bending again.
   * `open-world/junction-surface.test.tsx` reads it back off the frames the
   * renderer was handed.
   */
  readonly junctionsTurned?: readonly TurnedJunction[] | undefined;
  /**
   * What #1550's procedural lots read of the corridor's footprints, built ONCE,
   * at the press, by `GameView`, from the SAME plans {@link mappedBuildings} is
   * indexed from — #1583. `sceneFrame` never plans: planning a dense corridor
   * can take its whole 400 ms budget, which a render frame cannot spend.
   * Absent is no mapped town, as on every ride with no corridor.
   */
  readonly mappedTown?: MappedTown | undefined;
  /**
   * Other real riders in a room, where to draw them — #783: the interest set's
   * riders (`net/interest.ts`), each as far from this rider as the
   * room has them (`room-ride.ts` §`drawnOthers`, #4957). Absent, or empty, on every ride with no room.
   *
   * ⚠️ **A distance and a speed, and nothing else**, on purpose: no name, no
   * power, no mass. What a renderer is handed about another rider is where they
   * are, and `GameView.test.tsx` §"#783" walks every frame for a mass.
   */
  readonly remoteRiders?: readonly RemoteRiderInput[] | undefined;
  /**
   * The most scenery this frame may carry — the current quality rung's
   * `scatterItems`, #245.
   *
   * ⚠️ **Optional, and absent means the target rung** rather than "no budget":
   * `atStartLine` and the browser harness build frames with no quality state
   * behind them at all, exactly as they build frames with no interpolation
   * behind them, and {@link SCATTER_MAX_ITEMS} is what every frame carried
   * before #245.
   *
   * ⚠️ **This is where the reduction is actually saved**, and it is a different
   * saving from the one `three-renderer.ts` makes with the same number. Here it
   * stops the items being *placed* — a sort over three hundred candidates on
   * the thread GATT notifications arrive on — and there it stops them being
   * *submitted*. A rung applied only in the renderer would leave a throttling
   * phone doing all the arithmetic and then throwing the answer away.
   */
  readonly scatterItems?: number | undefined;
  /**
   * The most structures this frame may carry — the current rung's
   * `structureItems`, #460. Optional for {@link scatterItems}' reason, and
   * absent means the target rung.
   */
  readonly structureItems?: number | undefined;
  /**
   * How far the rider's cranks have turned, in radians — #349.
   *
   * Integrated from the cadence reading by `GameView`, which is where the
   * frame clock and the sensors both are; this file only carries it onto the
   * rider's own marker. Optional for the reason {@link riderDistance} is: the
   * start line and the browser harness build frames with no ride behind them.
   */
  readonly crankAngle?: number | undefined;
  /**
   * Whether the rider's cranks are being turned by a cadence reading this
   * frame — #625, `bicycle.ts` §`cadenceTurns`, supplied by `GameView` beside
   * {@link crankAngle}. The realistic body rocks only while it is.
   *
   * ⚠️ **Optional the safe way round**: absent is a rider who is NOT
   * pedalling, which is what the start line and a harness frame with no
   * cadence behind it are. A `GameView` that stopped supplying it would draw a
   * still rider, and `GameView.test.tsx` reads it off the frame for that
   * reason.
   */
  readonly pedalling?: boolean | undefined;
  /**
   * The cadence turning the rider's cranks, in rpm — #1999, `bicycle.ts`
   * §`turningCadence`, supplied by `GameView` beside {@link pedalling}. The
   * rider's drawn position is chosen from it with their power, grade and speed
   * (`posture.ts`). Absent is no cadence reading, which is what a rider with
   * no sensor has: the rules then go on what else there is.
   */
  readonly cadence?: number | undefined;
  /**
   * Draws every rider on the centreline, upright, as every frame did before
   * #499 — the control the browser gate measures the line against, and
   * nothing else. Absent, or `false`, is the line (`racing-line.ts`).
   *
   * ⚠️ **Optional the safe way round.** `check-wiring.mjs` §Limits is explicit
   * that an optional field nobody supplies is a hole no gate here can see; that
   * is a hole only when its absence switches something OFF. Absent here is the
   * feature, so a ride that forgot it rides the line.
   */
  readonly centreline?: boolean | undefined;
  /**
   * Draws every rider at their own odometer and speed, never eased off for a
   * bend, as every frame did before #1998 — the control the owner's frames
   * and a test of a lean past 25° are drawn with, and nothing else. Absent,
   * or `false`, is the easing (`bend-easing.ts`). Optional the safe way
   * round, for {@link centreline}'s reason.
   */
  readonly uneased?: boolean | undefined;
  /**
   * The path the riders are drawn along and the camera follows, where it is
   * not `drawn-line.ts` §`drawnLine` of {@link profile} — #2989. An
   * open-world ride's road eases a new view's line in from the one drawn
   * before it (`open-world/line-ease.ts`), so that a junction choice made
   * before the lock moves neither the drawn rider nor the camera (ADR 0089
   * C-6). Read only where the riders are drawn on a path at all
   * (@see easingLine). A path on {@link profile}, always: `road.ts`
   * §`drawnPath` builds it on the view the frame is handed.
   *
   * ⚠️ **Optional the UNSAFE way round**: absent is the view's own line, so a
   * `GameView` that stopped supplying it would draw the jump C-6 rules out,
   * and green. `open-world/ride-loop-wiring.test.tsx` reads it back off the
   * frames the renderer is handed.
   */
  readonly drawnPath?: DrawnLine | undefined;
  /**
   * How far the ride had gone at {@link profile}'s distance zero, in metres —
   * #4944: an open-world ride's road view starts further along the ride each
   * time it is laid again (`open-world/road.ts` §`OpenWorldRoadView.origin`),
   * and {@link riderDistance} and {@link botDistance} are read from there. The
   * rider's and the pacer's wheels turn by the ride's own distance, which this
   * gives back, so a view laid again does not jump them. Nought on every
   * other ride.
   *
   * ⚠️ **Optional the UNSAFE way round**: a `GameView` that stopped supplying
   * it would jump the wheels at every new view, and green.
   * `open-world/ride-loop-wiring.test.tsx` reads it back off the frames the
   * renderer is handed.
   */
  readonly profileStartsAt?: number | undefined;
  /**
   * Leaves the trees, shrubs and rocks standing on a settlement's ground, as
   * every frame did before #1534 — the browser gate's control, and nothing
   * else. Absent, or `false`, clears them (`settlements.ts`
   * §`clearOfSettlements`). Optional the safe way round, for
   * {@link centreline}'s reason.
   */
  readonly settlementsWooded?: boolean | undefined;
  /**
   * Builds no procedural lot in a mapped town, as every frame did before
   * #1550 — the browser gate's `-lots` control, and nothing else. Absent, or
   * `false`, fills mapped built-up land that has no footprints with lots
   * (`settlements.ts` §`lotsAt`). Optional the safe way round, for
   * {@link centreline}'s reason.
   */
  readonly lotsOff?: boolean | undefined;
  /**
   * How many people the rung draws as bodies — #1541 (`quality.ts`
   * §`QualitySettings.people`): `people.ts` §`PEOPLE_NEAR_MAX` at most.
   * Absent, or 0, places nobody.
   *
   * ⚠️ **Optional the UNSAFE way round**, which `check-wiring.mjs` §Limits
   * names: a ride that forgot it draws no people. `realistic-choice.test.tsx` §"#1541"
   * reads it back off the frame the renderer was handed, as it reads
   * `crankAngle`; the owner's page passes it in `browser/realistic/frame.ts`.
   */
  readonly people?: number | undefined;
  /**
   * Places people with #1541's rule OFF — on a line's every point and between,
   * carriageway or not (`people.ts` §`PeopleOptions.rule`): the browser gate's
   * control, and nothing else. Absent, or `false`, keeps everybody off the
   * carriageway. Optional the safe way round, for {@link centreline}'s reason.
   */
  readonly peopleOnTheRoad?: boolean | undefined;
  /**
   * Whether people walk both verges of the road as well — #2969
   * (`people.ts` §`vergeWalks`): `GameView` says so on a built-in level's
   * Delivery round, whose corridor maps no footway and builds no village
   * street, so nobody walked it. Absent, or `false`, walks only the streets
   * and the mapped footways, as before. Scenery only.
   */
  readonly vergeWalkers?: boolean | undefined;
  /**
   * Whether this ride may put other cyclists on the road — #2722
   * (`scenery-cyclists.ts`): `GameView` says so on a free ride or a workout,
   * and since #4363 beside the pacer and in a group ride, and on nothing else,
   * where another rider on the road means something — a lap race, a room, a
   * Delivery round or a ghost. They are placed only at a rung that draws
   * {@link people}, so they switch off with the people when the tablet steps
   * down, and never where {@link ghost} or {@link remoteRiders} is given, or
   * {@link raceBots} or {@link steeredLateral} without {@link groupRide},
   * whatever this says. In a group ride only those coming the other way: one
   * riding the rider's way would pass through the bunch, and read as a bot
   * misbehaving (the owner's ruling of 2026-12-14).
   *
   * ⚠️ **Optional the UNSAFE way round**, which `check-wiring.mjs` §Limits
   * names: a ride that forgot it draws nobody on the road.
   * `realistic-choice.test.tsx` §"#2722" reads it back off what `GameView`
   * asked `sceneFrame` for.
   */
  readonly sceneryCyclists?: boolean | undefined;
  /**
   * #1542's changes switched off, each restoring the countryside before it —
   * the realistic page's `-land-planting`, `-land-boundaries` and
   * `-ground-clutter` levers, and nothing else (`land-class.ts`
   * §`CountrysideLever`). Absent, or empty, is every change on. Optional the
   * safe way round, for {@link centreline}'s reason.
   */
  readonly countrysideOff?: readonly CountrysideLever[] | undefined;
  /**
   * #2685's golf courses and cemeteries drawn as their parks' planting alone:
   * no stripes, greens, bunkers or paths on the ground and nothing standing on
   * it (`park-dressing.ts`) — the realistic page's `-park-dressing` lever, and
   * nothing else. Optional the safe way round, for {@link centreline}'s reason.
   */
  readonly parkDressingOff?: boolean | undefined;
  /**
   * #3286's cows, sheep and bales left out of the fields (`field-life.ts`) —
   * the realistic page's `-field-life` lever, and nothing else. Optional the
   * safe way round, for {@link centreline}'s reason.
   */
  readonly fieldLifeOff?: boolean | undefined;
  /**
   * Whether this frame plans the ground cover beside the road
   * (`ground-cover.ts`, #4642): `true` on a rung of the realistic world that
   * draws it (`quality.ts` §`QualitySettings.scenery`), which is what
   * `GameView` passes. Optional the safe way round, for {@link centreline}'s
   * reason: absent, nothing is planned and the frame carries none.
   */
  readonly groundCover?: boolean | undefined;
  /**
   * #2389's course dressing left off the road (`course-dressing.ts`) — the
   * realistic page's `-dressing` lever, and nothing else. Optional the safe
   * way round, for {@link centreline}'s reason.
   */
  readonly dressingOff?: boolean | undefined;
  /**
   * Whether this ride may stand parked cars on its mapped driveways, aprons
   * and side streets — #3278 (`parked-cars.ts`): `GameView` says so on every
   * ride but a Delivery round, whose parked cars are obstacles it places by
   * its own rules and must not be mistaken for scenery. The realistic page
   * says so unless its `-parked-cars` lever is off. Scenery only: no
   * simulation or trainer reads a car.
   *
   * ⚠️ **Optional the UNSAFE way round**, which `check-wiring.mjs` §Limits
   * names: a ride that forgot it has empty streets. `realistic-choice.test.tsx`
   * §"#3278" reads it back off what `GameView` asked `sceneFrame` for.
   */
  readonly parkedCars?: boolean | undefined;
  /**
   * Whether this ride may put moving cars on the road — #3283
   * (`moving-cars.ts`): oncoming in the other lane and crossing ahead at a
   * mapped crossroads. `GameView` says so on a free ride or a workout, and
   * since #4363 beside the pacer and in a group ride, as it says
   * {@link sceneryCyclists}, and since #4554 in a Delivery round, whose own
   * {@link roundTraffic} says which: never in a lap race, a room, or beside a
   * ghost. They are placed only on a route ride
   * with map data ({@link worldCorridor}, and never an open-world view, which
   * #2916 decides for), at a rung that draws {@link people}, and never where
   * {@link ghost} or {@link remoteRiders} is given, or {@link raceBots} or
   * {@link steeredLateral} without {@link groupRide} or {@link roundTraffic},
   * whatever this says. Never over a drawn rider (#4363, {@link placedMovingCars}). Scenery only:
   * no simulation, event or trainer reads a car.
   *
   * ⚠️ **Optional the UNSAFE way round**, which `check-wiring.mjs` §Limits
   * names: a ride that forgot it has no traffic. `realistic-choice.test.tsx`
   * §"#3283" reads it back off what `GameView` asked `sceneFrame` for.
   */
  readonly movingCars?: boolean | undefined;
  /**
   * A Delivery round's oncoming cars at this frame's drawn distance — #4554,
   * ADR 0114: `delivery/traffic.ts` §`DeliveryTraffic.oncomingAt`, the plan's
   * own cars less those the round rules out. A frame that carries them places
   * these and no other car: no crossing one, and none hidden or remembered
   * from frame to frame (D-3.4). Read only where {@link movingCars} says so.
   *
   * ⚠️ **Optional the safe way round**: a round that forgot it has no traffic
   * at all, never cars its houses and obstacles did not rule on.
   * `delivery-wiring.test.tsx` reads the cars back off the frames of a round.
   */
  readonly roundTraffic?: readonly OncomingInReach[] | undefined;
  /**
   * Whether this frame is a group ride's — #4363: #3303's bots, drawn as
   * {@link raceBots}, and the rider where the ride steers them
   * ({@link steeredLateral}). The only ride with either of those two that
   * {@link sceneryCyclists} and {@link movingCars} may put anything on the
   * road for, so a lap race, which draws both too, never gets any whatever
   * they say. `GameView` says so on a group ride and on nothing else.
   *
   * ⚠️ **Optional the UNSAFE way round**, which `check-wiring.mjs` §Limits
   * names: a group ride that forgot it has an empty road.
   * `group-ride/group-ride-wiring.test.tsx` §"#4363" reads it back off what
   * `GameView` asked `sceneFrame` for.
   */
  readonly groupRide?: boolean | undefined;
  /**
   * What this ride remembers of its moving cars between frames — #4363
   * ({@link MovingCarMemory}, made by {@link movingCarMemory}): the cars
   * hidden from the pacer's or a group's way, kept hidden while in reach, and
   * what placed each crossing car under way. The caller holds one a ride and
   * hands the same one to every frame of it: `GameView` makes one as each
   * ride starts. Nothing else reads or writes it, so a frame depends on the
   * frames before it through this alone, and never on another caller's.
   * Absent, a frame remembers nothing, and is a function of its input alone.
   *
   * ⚠️ **Optional the UNSAFE way round**, which `check-wiring.mjs` §Limits
   * names: a ride that forgot it brings a car it hid back into view in the
   * middle of the road. `GameView.test.tsx` §"#4363" reads it back off what
   * `GameView` asked `sceneFrame` for.
   */
  readonly movingCarMemory?: MovingCarMemory | undefined;
  /**
   * Whether a member of the group may move into the oncoming lane within so
   * many seconds — #4374 (`group-ride/ride-group.ts` §`groupPullOffWithin`),
   * from the rules' own clock: an oncoming car that would still be coming by
   * then is never brought into view ({@link placedMovingCars}), rather than
   * hidden in the middle of the road as the member moves out. Asked once a
   * car, as it comes into reach, and only with {@link movingCarMemory}, which
   * says which cars are in reach already. Absent on every ride but a group's,
   * and no car is then held back.
   */
  readonly pullOffWithin?: ((seconds: number) => boolean) | undefined;
  /**
   * #2973's nearby streets left undrawn: only the route, its junctions'
   * stubs and its overpasses' roads (`nearby-streets.ts`) — the realistic
   * page's `-nearby-streets` lever, and nothing else. Optional the safe way
   * round, for {@link centreline}'s reason.
   */
  readonly nearbyStreetsOff?: boolean | undefined;
  /**
   * #3107: where an open-world ride's streets are read a slice a frame —
   * its nearby streets and its junctions, each handed on as last read until
   * a new reading is whole (`nearby-streets.ts` §`NearbyStreetScan`,
   * `cross-streets.ts` §`JunctionScan`). One for the ride
   * (`open-world/road.ts` §`OpenWorldRoad.streetScans`), since what is read
   * is kept across the views and corridors the ride goes through. Absent,
   * every other ride's, the streets are read whole, once, as they were:
   * a route ride's road and corridor are fixed when it starts.
   *
   * #3119: and where the scenery along its ways out ({@link waysOut}) is
   * placed a few ways a frame (`scatter.ts` §`WaysOutPlacing`). Absent,
   * every way handed is placed on the frame it is handed.
   */
  readonly streetScans?: StreetScans | undefined;
  /**
   * #2972's mapped footways, cycleways, park paths, steps and zebras left
   * undrawn (`footway-surfaces.ts`) — the realistic page's `-footways` lever,
   * the tablet's cost pair, and nothing else. Optional the safe way round, for
   * {@link centreline}'s reason.
   */
  readonly footwaysOff?: boolean | undefined;
  /**
   * #4631's rule left off: every tree, shrub and rock where its placer stood
   * it, on a mapped footway or a pavement if that is where
   * (`walked-ground.ts`) — the realistic page's `-walked-ground` lever, the
   * before of its by-eye pair, and `trees-on-surfaces.test.ts`' control.
   * Nothing else. Optional the safe way round, for {@link centreline}'s
   * reason: a ride that forgot it keeps its trees off the footways.
   */
  readonly walkedGroundOff?: boolean | undefined;
  /**
   * Where a Delivery round has steered the rider across the road, in metres
   * right of the centre line — #1820, `delivery/steer.ts`
   * §`steeredLateralFor`. It takes the racing line's place for the RIDER
   * only, in {@link lateralOf}; nobody else is steered. A drawing, never
   * physics: `simulation.ts` never reads it.
   *
   * #4554, ADR 0114 D-1.3: less the ease that draws a rider steering into the
   * oncoming half in the middle while a car passes (`delivery/traffic.ts`
   * §`clearOfTraffic`), on a stretch where no obstacle can meet them.
   *
   * The rider is drawn there exactly, the offset the obstacles meet, and a
   * bot or ghost level with them makes the room instead (#1853,
   * {@link lateralOf}) — or just behind them, until it is behind the camera
   * (#1863).
   *
   * ⚠️ **Optional the UNSAFE way round**, which `check-wiring.mjs` §Limits
   * names: a Delivery ride that forgot it draws the rider on the line while
   * the obstacles meet them in a lane. `delivery-wiring.test.tsx` reads it
   * back off the input every frame of a round was built from (#1853). Absent
   * on every other ride, a room ride included (DL9).
   */
  readonly steeredLateral?: number | undefined;
  /**
   * How fast the steered rider is DRAWN moving across the road, in metres a
   * second, positive to the right — #2456: `lane-change-lean.ts`
   * §`dampedSway` of `lanes.ts` §`sidewaysSpeedOf`, held by `GameView`'s frame
   * loop. It turns the rider's bicycle into a lane change and leans them the
   * way they are going ({@link lateralOf}, `lane-change-lean.ts`), and does
   * not move where they are drawn: that is still {@link steeredLateral}
   * exactly. Read only where {@link steeredLateral} is given.
   *
   * ⚠️ **Optional the UNSAFE way round**, as {@link steeredLateral} is: a ride
   * that forgot it draws a lane change as the slide #2456 was filed about.
   * `lap-race-wiring.test.tsx` and `delivery-wiring.test.tsx` read it back off
   * the frames a lane change was drawn from.
   */
  readonly steeredSway?: number | undefined;
  /**
   * How fast {@link steeredSway} is changing, in metres a second a second,
   * positive to the right — #2494: what `GameView`'s `dampedSway` moved it by
   * over the frame, divided by the frame's time. The drawn bicycle's heading
   * into a lane change turns at a rate in step with it, and the bars turn by
   * the steer that rate asks for (`bicycle.ts` §`steerAngle`). Read only
   * where {@link steeredSway} is given; absent, a lane change turns no bars.
   *
   * ⚠️ **Optional the UNSAFE way round**, as {@link steeredSway} is:
   * `delivery-wiring.test.tsx` and `lap-race-wiring.test.tsx` read the bars'
   * steer back off the markers a lane change was drawn with.
   */
  readonly steeredSwayRate?: number | undefined;
  /**
   * Where the chase camera's EYE stands across the road, in metres right of
   * the centre line, where it is not behind the rider — #2396,
   * `delivery/camera-clear.ts` §`eyeLateralBesideParkedCars`: a Delivery
   * round moves it off a parked or a moving car it is alongside, so the
   * camera never passes through one. The camera still looks at the road on the rider's
   * line ({@link cameraPose}). Absent, the eye is behind the rider, as on
   * every ride before #2396.
   *
   * ⚠️ **Optional the UNSAFE way round**, which `check-wiring.mjs` §Limits
   * names: a Delivery ride that forgot it drives the camera into a parked
   * car. `delivery-wiring.test.tsx` reads it back off the input every frame
   * of a round was built from.
   */
  readonly cameraLateral?: number | undefined;
  /**
   * A lap race's bots, where to draw them — #1902: each a `bot` marker, an
   * instance in the riders' own meshes (#368), so seven of them cost the
   * frame no draw call. Only those on the corridor this frame built are
   * drawn, for {@link remoteRiders}' reason. Absent on every other ride.
   */
  readonly raceBots?: readonly RaceBotInput[] | undefined;
  /**
   * The rider's own lap-race hit effect, while one runs on them — #1902
   * (`lap-race/in-view.ts` §`hitLook`). @see RiderMarker.hit
   */
  readonly riderHit?: RaceHitLook | undefined;
  /**
   * The rider's crash in a Delivery round, while one is drawn — #2454,
   * `delivery/crash-look.ts`: how far into the crash pose they are (0 on the
   * bike, 1 on the ground, §`crashShare`) and which side they fall to. Their
   * roll is drawn toward the fallen bicycle's (§`crashedRoll`) and their pedal
   * stroke stopped; where they are drawn is unchanged, so the camera does
   * nothing new. A drawing, never physics: `simulation.ts` never reads it.
   *
   * ⚠️ **Optional the UNSAFE way round**: a round that forgot it draws a crash
   * as nothing, which is what #2454 was filed about. `delivery-wiring.test.tsx`
   * reads the fallen rider back off the frames of a round with a crash in it.
   *
   * #2493: `seconds`, how long ago the crash was, while motion is not reduced:
   * the rider's marker then carries the crash (`RiderMarker.crash`) and the
   * realistic rider plays its crash clip. Absent under reduced motion, which
   * keeps #2475's still pose.
   */
  readonly riderCrash?:
    | { readonly share: number; readonly side: CrashSide; readonly seconds?: number | undefined }
    | undefined;
}

/**
 * A lap-race bot, where to draw it — #1902. @see SceneInput.raceBots
 *
 * ⚠️ **Its distance is the DRAWN one** (ADR 0060 D-3.3: `effortDistance +
 * raceOffset`), as an odometer on this ride's road; what it rode is never
 * read here. A race runs on a loop, and a bot a lap or more from the rider is
 * drawn on the lap of the road the frame built (#2516, `onTheCorridorsLap`).
 */
export interface RaceBotInput {
  /** The bot's own id, the same all ride (#5003). @see RiderMarker.who */
  readonly id?: string | undefined;
  readonly distanceMetres: number;
  readonly speedMetresPerSecond: number;
  /**
   * Its lane's place across the road, metres, positive to the rider's right
   * (`lap-race/in-view.ts` §`laneLateral`). It is drawn there, and moved
   * aside only to make room for the rider when level with them ({@link lateralOf}).
   */
  readonly lateralMetres: number;
  /**
   * How fast that place is moving across the road, metres a second, positive
   * to the right (#2544, `lap-race/pack-layout.ts`): the bicycle turns and
   * leans into it as a steered rider's does (#2456). Absent or nought, it
   * rides straight.
   */
  readonly swayMetresPerSecond?: number | undefined;
  /**
   * Whether the race's pack layout placed it (#2544), which keeps it clear of
   * the rider already: then it is drawn at {@link lateralMetres} as it is,
   * never moved aside, which would put two bots beside the rider on one spot.
   */
  readonly laidOut?: boolean | undefined;
  /** Its hit effect, while one runs on it. @see RiderMarker.hit */
  readonly hit?: RaceHitLook | undefined;
  /** Which body it is drawn as, seeded for the race (#2839). @see RiderMarker.body */
  readonly body?: RiderBody | undefined;
  /** Which skin tone it is drawn with, seeded from its id (#3214). @see RiderMarker.skin */
  readonly skin?: number | undefined;
}

/** Another real rider, where to draw them — #783. @see SceneInput.remoteRiders */
export interface RemoteRiderInput {
  /** The room's id for them, which decides their side of the road when level with another. */
  readonly riderId: number;
  /**
   * Along the route, the room's odometer, in metres. On a loop, a rider a lap
   * or more from this one is drawn on the lap of the road the frame built
   * (#2529, `onTheCorridorsLap`).
   */
  readonly distanceMetres: number;
  readonly speedMetresPerSecond: number;
  /** What to write over them on the road, if anything. @see RiderMarker.label */
  readonly label?: string | undefined;
  /** The one rider *Follow* chose. @see RiderMarker.followed */
  readonly followed?: boolean | undefined;
  /** Which body they are drawn as, where the ride knows one (#2839). @see RiderMarker.body */
  readonly body?: RiderBody | undefined;
}

/** One open-world ride's readings of its streets. @see SceneInput.streetScans */
export interface StreetScans {
  readonly nearby: NearbyStreetScan;
  readonly junctions: JunctionScan;
  /** #3119: and the ways out whose scenery a frame may place. */
  readonly ways: WaysOutPlacing;
}

/**
 * `input` with the ways out a frame may place the scenery along — #3119: of
 * an open-world ride's, those its {@link StreetScans.ways} hands on; every
 * other ride's as handed. The same object where that is every way.
 */
function withWaysPlaced(input: SceneInput): SceneInput {
  // Called on a frame with no ways too: that spends the ride's first call (PR #3125's review).
  if (input.streetScans === undefined) return input;
  const ways = input.waysOut ?? [];
  const placed = input.streetScans.ways.placing(
    ways,
    (input.state.ride.distance as number) + (sceneryAnchor(input.profile)?.origin ?? 0),
  );
  return placed === ways ? input : { ...input, waysOut: placed };
}

/**
 * `input` with no village made up where its route's own file covers — #4645.
 * A ride's planned ground is already so (`late-scenery.ts`
 * §`rideScenerySteps`), and is left the object its plans are kept against; a
 * ride with no map has none, and is handed one here.
 */
function withOpenLand(input: SceneInput): SceneInput {
  const { composition, landClass = NO_LAND_CLASS, profile } = input;
  return composition === undefined || landClass.keptOpen !== undefined
    ? input
    : { ...input, landClass: openLand(composition, profile, landClass) };
}

/**
 * `input` drawn on past its route's end where the view reaches it — #3336,
 * `past-the-finish.ts`: the same object everywhere else.
 */
function drawnOnPastTheEnd(input: SceneInput): SceneInput {
  const odometer = Math.max(input.state.ride.distance, input.riderDistance ?? 0);
  const profile = drawnPastTheFinish(input.profile, odometer);
  if (profile === input.profile) return input;
  // …and no mapped building stands on the road drawn on.
  return input.mappedBuildings === undefined
    ? { ...input, profile }
    : { ...input, profile, mappedBuildings: clearOfTheRoadOn(input.mappedBuildings, profile) };
}

/**
 * The slope each item of a frame's scatter is drawn sheared by — #4774,
 * {@link SceneFrame.scatterSlopes}: written by `landform.ts`
 * §`standingOnGround` as it stands each wall, hedge and fence, and lent to the
 * frame, as the frame's ground is. One for every frame this module builds, so
 * asking for it allocates nothing but when a frame holds more than any before.
 */
const SCATTER_SLOPES: RunSlopes = { values: new Float32Array(512) };

/**
 * The height an item stands at for the whole ride, whichever leg's ground this
 * frame draws over it, or `false` for one that stands on the frame's: a
 * plant's ({@link isScattered}, #4907), and since #4810 a village house
 * model's floor, `NaN` for one whose plot is empty. @see settledHeightAt. On an
 * open-world view a plant's is `'planned'` (`landform.ts` §`sheetNearest`).
 */
function settledAt(
  input: SceneInput,
  seed: number,
  riderDistance: number,
  item: ScatterItem,
): number | false | 'planned' {
  const house = item.house !== undefined && groundedFootprintOf(item) !== undefined;
  if (!house && !isScattered(item)) return false;
  // #4894: an open-world ride has no road known ahead to ask.
  if (!house && sceneryAnchor(input.profile) !== undefined) return 'planned';
  return (
    settledHeightAt(
      input.profile,
      input.origin,
      seed,
      input.landClass ?? NO_LAND_CLASS,
      riderDistance,
      item.x,
      item.z,
      house ? item : undefined,
    ) ?? false
  );
}

/** For what is only kept or left out by this frame's ground, and is stood on it later. */
const asPlanned = (): boolean => true;

/** Builds one frame. */
export function sceneFrame(given: SceneInput): SceneFrame {
  // #3336: past a route's end, the road and the world go on.
  const handed = drawnOnPastTheEnd(given);
  // #3119: the ways out whose scenery this frame may place, a few new ones a frame.
  const input = withOpenLand(withWaysPlaced(handed));
  // #1998: where the rider is DRAWN — eased off for a sharp bend — which is
  // where the corridor, the camera and the scenery are built around.
  const riderDistance: number = drawnRider(input).distance;
  // #3133: the junctions the route turns through in view, drawn as the
  // streets meeting there, with the road's lines stopped at their mouths.
  const surfaces = junctionSurfacesInView(input, riderDistance);
  // #4937: a film shot that looks back has more of it built behind the rider.
  const behind = input.behindMetres === undefined ? {} : { behindMetres: input.behindMetres };
  // #4982: the road's points stand still on a winding road. #4989: and a rider
  // laid across the points under them, as a group ride's, a Delivery round's and
  // a lap race's are, is given ones that do not (`terrain.ts` §`riddenRoad`).
  const laid = { ...behind, ridden: drawnPathOf(input) === undefined };
  const corridor =
    surfaces.length === 0
      ? roadCorridor(input.profile, input.origin, riderDistance, laid)
      : roadCorridor(input.profile, input.origin, riderDistance, {
          ...laid,
          unpainted: surfaces.map((surface) => surface.mouths),
        });
  // O(1), and recomputed per frame for the reason `worldStyle` is: a cache
  // keyed on a profile is a second source of truth a route change has to
  // remember to clear. One seed for the scenery and the ground under it, so a
  // tree and the hillside it stands on are hashed from the same route.
  const seed = scatterSeed(input.profile);
  const riders = placedRiders(input, corridor);
  // #1565: the cross streets along exactly the stretch of road this frame drew
  // — mapped where the corridor has streets (found once a corridor), and a
  // crossroads at each procedural village — before the scenery, which is kept
  // off them.
  const junctions =
    input.worldCorridor === undefined
      ? undefined
      : input.streetScans === undefined
        ? mappedJunctions(
            input.worldCorridor,
            input.profile,
            input.origin,
            seed,
            input.landClass ?? NO_LAND_CLASS,
          )
        : // #3107: an open-world ride's, a slice a frame.
          input.streetScans.junctions.junctions(
            input.worldCorridor,
            input.profile,
            input.origin,
            seed,
            input.landClass ?? NO_LAND_CLASS,
            { rideOrigin: sceneryAnchor(input.profile)?.origin ?? 0, riderMetres: riderDistance },
          );
  // #3095: the ways out the route does not take that this frame's view
  // reaches, each as far along it as the view reaches through its junction.
  const reachesTo = (corridor.centre[corridor.centre.length - 1] as CorridorPoint).along;
  const reached = waysReached(input, reachesTo);
  // #3119: but every way handed is drawn as road where nothing else draws it,
  // placed or not: a way the junction prompt offers is never a turn into a
  // hedge, and the way roads keep to their own bound a frame.
  const reachedRoads = input === handed ? reached : waysReached(handed, reachesTo);
  // #458. Built from the corridor just built, so the ground's innermost
  // column is the road's outermost one — `landform.ts` says why that is the
  // whole of the no-crack guarantee. Every band, whatever the rung: the
  // renderer draws a prefix of them (`three-renderer.ts` §`TerrainBelt`), so
  // the rung moves no vertex and the scenery stands on the same ground.
  // #3319: built ahead of the scenery, which stands the street trees on it;
  // #4357: and ahead of the junctions' arms and the streets, which are kept
  // on it.
  const ground = terrainCorridor(
    input.profile,
    input.origin,
    corridor,
    seed,
    input.landClass ?? NO_LAND_CLASS,
  );
  // #4357: no junction whose mouth is off the road this frame draws and over
  // another pass's ground — behind the near end on a descending hairpin.
  const roadSideRoads = armsOnTheDrawnRoad(
    sideRoadsAt(
      input.profile,
      input.origin,
      seed,
      (corridor.centre[0] as CorridorPoint).along,
      (corridor.centre[corridor.centre.length - 1] as CorridorPoint).along,
      riderDistance,
      input.worldCorridor === undefined
        ? []
        : joinedJunctions(
            // #3253: a level crossing is no longer an arm of these. The railway
            // is drawn along its whole line, the crossing with it (`railway` below).
            junctions ?? [],
            // #2695: and a mapped track or bridleway, drawn unpaved.
            mappedTracks(
              input.worldCorridor,
              input.profile,
              input.origin,
              seed,
              input.landClass ?? NO_LAND_CLASS,
            ),
          ),
      input.landClass ?? NO_LAND_CLASS,
      // #4357: none past the far end of the road this frame draws: the ground
      // there may be another pass's, and an arm's mouth would stand on nothing
      // at its own road's height.
      0,
    ),
    input.profile,
    (corridor.centre[0] as CorridorPoint).along,
    (corridor.centre[corridor.centre.length - 1] as CorridorPoint).along,
    ground,
  );
  // #3095: and each village's crossroads along every way out, as the way's own
  // view lays it, so a choice moves none of them from one street to another.
  const crossSideRoads = withVillageCrossroadsOnWays(
    roadSideRoads,
    reached,
    input,
    seed,
    riderDistance,
  );
  // #459, #2661: the streams' bridges and the mapped overpasses and
  // underpasses in view, before the scenery too — since #2699 an overpass's
  // road runs on off both ends of its deck, and is a side road: drawn in the
  // road's material by the same mesh and kept clear of the scenery.
  const ways = waterways(input.profile, seed, input.landClass ?? NO_LAND_CLASS);
  const waterBridges = bridgeParts(input.profile, input.origin, corridor, ways);
  // #3105: and, on an open-world view, the mapped bridges and tunnels the
  // ridden road itself is on (`mapped-spans.ts`): parapets along the whole
  // mapped span, a portal at each tunnel mouth, in the same belt's boxes.
  // #4451: and on a route ride its mapped bridges' parapets, on the route's
  // own heights. No portal there: a route's tunnel has no hill drawn over it.
  const mappedSpans =
    input.worldCorridor === undefined
      ? NO_RIDDEN_SPANS
      : sceneryAnchor(input.profile) === undefined
        ? routeBridgeSpans(
            input.worldCorridor,
            input.profile,
            input.origin,
            (corridor.centre[0] as CorridorPoint).along,
            reachesTo,
          )
        : riddenSpans(input.worldCorridor, input.profile, input.origin);
  const spanParts = riddenSpanParts(
    input.profile,
    input.origin,
    corridor,
    mappedSpans,
    ways,
    riderDistance,
    MAXIMUM_BRIDGE_PARTS - waterBridges.length,
  );
  const streamBridges = spanParts.length === 0 ? waterBridges : [...waterBridges, ...spanParts];
  const passing = crossingsInView(input, corridor, seed, riderDistance, streamBridges.length);
  // #2973: and the mapped streets that never touch the route, out to the fog —
  // side roads too, so the same mesh draws them and the scenery keeps off them.
  const nearbyFound: NearbyStreets =
    input.worldCorridor === undefined || input.nearbyStreetsOff === true
      ? NO_NEARBY_STREETS
      : input.streetScans === undefined
        ? nearbyStreets(input.worldCorridor, input.profile, input.origin)
        : // #3107: an open-world ride's, a slice a frame.
          input.streetScans.nearby.streets(input.worldCorridor, input.profile, input.origin);
  const nearby =
    input.worldCorridor === undefined || input.nearbyStreetsOff === true
      ? NO_SIDE_ROADS
      : nearbyStreetsAt(
          nearbyFound,
          input.profile,
          input.origin,
          seed,
          riderDistance,
          input.landClass ?? NO_LAND_CLASS,
        );
  // #3253: and the mapped railway in view — ballast, sleepers and rails along
  // every line, the road's surface and the signs at a level crossing, a deck
  // on a bridge. Side roads too: the same mesh draws them, in the same call,
  // and the scenery keeps off the track as off a street.
  const railway =
    input.worldCorridor === undefined
      ? NO_SIDE_ROADS
      : railTrackAt(
          railTrack(input.worldCorridor, input.profile, input.origin),
          input.profile,
          input.origin,
          seed,
          riderDistance,
          input.landClass ?? NO_LAND_CLASS,
        );
  // #4796: and a turning place at the end of a road that turns back at one
  // point. A side road too: the same mesh, the same call, and the scenery
  // keeps off it.
  const turningPlaces = turningPlacesAt(
    input.profile,
    input.origin,
    (corridor.centre[0] as CorridorPoint).along,
    (corridor.centre[corridor.centre.length - 1] as CorridorPoint).along,
  );
  const streetRoads =
    passing.roads.length === 0 &&
    nearby.length === 0 &&
    surfaces.length === 0 &&
    railway.length === 0 &&
    turningPlaces.length === 0
      ? crossSideRoads
      : [
          ...crossSideRoads,
          ...passing.roads,
          ...nearby,
          ...surfaces.map((surface) => surface.road),
          ...railway,
          ...turningPlaces,
        ];
  // #3106: and every way out of an open-world junction, wherever none of the
  // above draws it — a fork, a street mapped on a bridge — so no way the
  // junction prompt offers is a turn into a hedge. Side roads too. Off with
  // the nearby streets, whose control would otherwise be drawn back in here.
  const onWays =
    input.nearbyStreetsOff === true
      ? NO_SIDE_ROADS
      : wayRoads(
          // #3123: and the road the rider turned off, each way from the junction.
          // #3119: on every way handed, placed or not (`reachedRoads`).
          withTurnedOff(reachedRoads, input, riderDistance),
          {
            profile: input.profile,
            origin: input.origin,
            seed,
            land: input.landClass ?? NO_LAND_CLASS,
            // The next junction's ways are read first, and those behind the rider last.
            riderMetres: riderDistance,
            drawnFromMetres: (corridor.centre[0] as CorridorPoint).along,
          },
          streetRoads,
        );
  const sideRoads = onWays.length === 0 ? streetRoads : [...streetRoads, ...onWays];
  // #4821: and the walls of every bridge the road is on, laid again round what
  // joins the road there. Nothing passes over or under it in this list: not an
  // overpass's road, nor a nearby street, which stops at the verge.
  const {
    bridges: streamBridgesOpen,
    crossings,
    walls,
  } = openAtMouths(
    input,
    corridor,
    ways,
    mappedSpans,
    { streamBridges, crossings: passing },
    riderDistance,
    seed,
    [...crossSideRoads, ...surfaces.map((surface) => surface.road), ...turningPlaces, ...onWays],
    railway,
  );
  // #1535: the village streets along exactly the stretch of road this frame
  // drew, for `scenery`'s reason — and outside the structures' budget,
  // because a street is one mesh rather than items a rung could thin.
  // #4357: none reaching past the far end onto another pass's ground.
  const { composition } = input;
  const laidStreets = onTheDrawnRoad(
    streetsAt(
      input.profile,
      input.origin,
      seed,
      (corridor.centre[0] as CorridorPoint).along,
      (corridor.centre[corridor.centre.length - 1] as CorridorPoint).along,
      // #1551: built once a corridor, so this is a lookup on every later frame.
      input.worldCorridor === undefined
        ? NO_PAVEMENT_DATA
        : pavementSides(input.worldCorridor, input.profile, input.origin),
      input.landClass ?? NO_LAND_CLASS,
      // #1637: and a city centre's street wherever the ride's urban class says
      // so, broken over the mapped junctions' mouths — both fixed at the press,
      // so this too is a lookup on every later frame. #3131: an open-world
      // view's own class, kept for the view and the plans it was read from.
      urbanOfTown(input.mappedTown, input.profile),
      junctions,
      // #3095: in pieces either side of every junction of the road in view.
      junctionsOn(input.profile, input),
    ),
    input.profile,
    input.origin,
    (corridor.centre[corridor.centre.length - 1] as CorridorPoint).along,
    ground,
  );
  // #4645: and none where a built-in route's own file sets the roadside out.
  const roadStreets =
    composition === undefined
      ? laidStreets
      : laidStreets.filter(({ from, to }) => !coversAny(composition, input.profile, from, to));
  // #4560: and those as they are drawn, with the tail cut off any that stands in
  // the air over the ground of the pass coming out of a descending hairpin.
  // What is kept off the streets is still kept off the whole of them.
  const shortened = withoutTails(
    roadStreets,
    input.profile,
    input.origin,
    (corridor.centre[0] as CorridorPoint).along,
    ground,
  );
  // #3095: and each village's street along every way out, so its pavements,
  // and the people on them, stay where they were through a choice.
  const { streets, trees: wayStreetTrees } = withVillageStreetsOnWays(
    roadStreets,
    reached,
    input,
    seed,
  );
  // #4349: the side streets on the ground this frame draws, not on the
  // nearest stretch's, which may be another pass of the route.
  layOnDrawnGround(sideRoads, ground);
  // #4833: and their trees over the whole route, where they can be told from it,
  // so the generated scenery's budget is shared with them ahead of the rider.
  const planted = streetTreesAhead(input, seed);
  // #4631: what a person walks, rides or drives on, which every tree, shrub
  // and rock is kept off, whoever placed it: every pass of the road, the
  // corridor's mapped footways (all of them, not the pieces this frame has in
  // reach, so none is cleared as the rider nears) and these streets' paving.
  const walked: WalkedGround | undefined =
    input.walkedGroundOff === true
      ? undefined
      : {
          profile: input.profile,
          origin: input.origin,
          seed,
          land: input.landClass ?? NO_LAND_CLASS,
          footways:
            input.worldCorridor === undefined || input.footwaysOff === true
              ? NO_FOOTWAY_GROUND
              : footwayGround(
                  input.worldCorridor,
                  input.profile,
                  input.origin,
                  seed,
                  input.landClass ?? NO_LAND_CLASS,
                ),
          streets,
        };
  // #4645: a built-in route's own planting and furniture, off the same ground.
  const composed =
    composition === undefined
      ? undefined
      : composedInView(
          composition,
          {
            profile: input.profile,
            origin: input.origin,
            seed,
            // As its planting was stood behind the loading screen.
            land: given.landClass ?? NO_LAND_CLASS,
            footways: walked?.footways ?? NO_FOOTWAY_GROUND,
            buildings: input.mappedBuildings,
          },
          riderDistance,
          (corridor.centre[0] as CorridorPoint).along,
          (corridor.centre[corridor.centre.length - 1] as CorridorPoint).along,
          // Beside generated scenery the two share it below, frame by frame.
          coversAll(composition, input.profile) ? scatterBudgetOf(input) : undefined,
          input.behindMetres,
        );
  const {
    scatter: items,
    emptied: emptiedOnWays,
    billboards,
    clearOfBuilt,
    boundaryNear,
  } = scenery(
    corridor,
    input,
    riderDistance,
    seed,
    sideRoads,
    reached,
    walked,
    // #3319: the trees along those streets' pavements, cleared as the natural
    // scenery is — each street's planted against its own road. Only those
    // over this frame's ground, as the scatter is below (#2099): a street
    // reaches past the stretch the frame draws, and a tree there would take
    // a slot of the scatter budget and then be dropped.
    standingOnGround(
      [
        ...inTheirBudget(
          offCutTails(
            streetTreesAt(
              roadStreets,
              input.profile,
              input.origin,
              seed,
              input.landClass ?? NO_LAND_CLASS,
            ),
            shortened,
          ),
          planted,
          corridor,
          input,
          riderDistance,
          seed,
        ),
        ...wayStreetTrees,
      ],
      ground,
      undefined,
      // #3319's review: a city's on its pavement's top, not the ground under it.
      // #4894: and the rest as planned until they are stood with the scatter below.
      asPlanned,
    ),
    streetRoads,
    // The owner's ruling of 2026-12-02 on PR #3578: and a mapped town's
    // verge and garden trees, on its residential land where no pavement is
    // laid — cleared, budgeted and stood as the street trees are, but off
    // every side road the frame draws, the ways out among them.
    standingOnGround(
      townTreesAt(
        input.profile,
        input.origin,
        seed,
        input.landClass ?? NO_LAND_CLASS,
        input.mappedBuildings,
        urbanOfTown(input.mappedTown, input.profile),
        (corridor.centre[0] as CorridorPoint).along,
        (corridor.centre[corridor.centre.length - 1] as CorridorPoint).along,
      ),
      ground,
      undefined,
      asPlanned,
    ),
    planted,
    composed?.plants,
    ground,
  );
  const camera = roundTheGroupTurn(
    cameraPose(
      corridor,
      riderDistance,
      (riders[0] as PlacedRider).lateral,
      // #2396: the eye moved off a parked car, where a Delivery round says so.
      input.cameraLateral,
      // #2422: on the path the rider is drawn along, where they are drawn on one.
      drawnPathOf(input),
    ),
    riders[0],
  );
  // #2722: the other cyclists on the road, kept clear of the riders. #3095:
  // and along every way out, as the way's own view places them. Read once,
  // because #4363's moving cars are kept clear of them.
  const cyclists = withCyclistsOnWays(placedCyclists(input, corridor, riders), reached, input);
  // #3278: read once, because #3283's moving cars are kept clear of them.
  const parked =
    input.worldCorridor === undefined || input.parkedCars !== true
      ? undefined
      : parkedCars(input, input.worldCorridor, nearbyFound, seed, riderDistance, ground);
  // #679: what stands at the lines, in the rider's units, near the rider.
  // #3336: at the ROUTE's lines, on a route drawn past its end too.
  const lines = linesNear(
    routeOf(input.profile),
    corridor,
    riderDistance,
    lineStands(routeOf(input.profile), input.units ?? 'metric'),
  );
  const footways =
    input.worldCorridor === undefined || input.footwaysOff === true
      ? NO_FOOTWAYS
      : footwaysInView(
          input.worldCorridor,
          input.profile,
          input.origin,
          seed,
          input.landClass ?? NO_LAND_CLASS,
          camera.x,
          camera.z,
          streets,
          // #4333: laid on this frame's ground, not the nearest stretch's.
          ground,
          // #4974: as far as a film shot's road is built behind it.
          Math.max(FOOTWAY_DRAW_METRES, input.behindMetres ?? 0),
        );
  const roadside = roadsideInView({
    profile: input.profile,
    origin: input.origin,
    seed,
    land: input.landClass ?? NO_LAND_CLASS,
    corridor,
    riderDistance,
    behindMetres: input.behindMetres,
    // #4451: and the mapped spans' parapets: a guard rail ran through them.
    // #4821: each side's own, where a side street's mouth opens one.
    bridges: walls,
    sideRoads,
    footways,
    streets,
    scenery: items,
    // #4832: and none across the way a path or a driveway takes to the road.
    joinsAt: (along, side) =>
      somethingJoinsAt(
        {
          profile: input.profile,
          origin: input.origin,
          corridor: input.footwaysOff === true ? undefined : input.worldCorridor,
          buildings: input.mappedBuildings,
        },
        along,
        side,
      ),
  });
  // #3279: the road signs placed from the route along this frame's road,
  // off its side roads, its driveways and its village pavements.
  const signs = nearestSigns(
    signsClearOf(
      roadSignsAt(
        input.profile,
        input.origin,
        seed,
        (corridor.centre[0] as CorridorPoint).along,
        (corridor.centre[corridor.centre.length - 1] as CorridorPoint).along,
        input.landClass ?? NO_LAND_CLASS,
      ),
      sideRoads,
      SCENERY_CLEARANCE,
      streets,
      input.mappedBuildings,
    ),
    riderDistance,
  );
  // #2389: the course dressing along this frame's road, none on a rung that
  // draws no structures, and off its side roads, its mapped buildings and
  // their driveways, its signs and its billboards. Drawn in the decoration
  // belt's one call.
  const dressing =
    input.dressingOff === true || (input.structureItems ?? STRUCTURE_MAX_ITEMS) <= 0
      ? NO_DRESSING
      : nearestDressing(
          dressingClearOf(
            courseDressingAt(
              input.profile,
              input.origin,
              seed,
              (corridor.centre[0] as CorridorPoint).along,
              (corridor.centre[corridor.centre.length - 1] as CorridorPoint).along,
              input.landClass ?? NO_LAND_CLASS,
            ),
            sideRoads,
            SCENERY_CLEARANCE,
            input.mappedBuildings,
            signs,
            billboards,
            BILLBOARD_FOOTPRINT,
          ),
          riderDistance,
        );
  // #2389's review: and the roadside's marker posts give way to it.
  const markerPosts = clearOfDressing(generatedOnly(input, roadside.posts), dressing);
  // #2099: and only where this frame's ground is drawn. The scenery is
  // placed from the route and the ground's reach is the frame's, which a
  // sharp bend tapers in before and after it. @see standingOnGround
  // #2761: and no building whose ground falls away under it further than its walls reach.
  // #3319's review: and a city's street tree left on its pavement's top.
  // Worked out here for #4369's review: the lights stand clear of what is drawn.
  // #4740, #4774: and a wall, hedge or fence along the ground under its two
  // ends, the slope it is drawn sheared by written beside it.
  const onItsOwn = (item: ScatterItem): boolean | number | 'planned' =>
    onItsPavement(item) || settledAt(input, seed, riderDistance, item);
  // #4928: along a way out, on the footing the ridden road's ground asks for.
  const footingWith =
    (crowded: ReadonlySet<ScatterItem>) =>
    (item: ScatterItem): GroundedFootprint | undefined =>
      alongWays.has(item) ? footingOnWay(item, crowded.has(item)) : groundedFootprintOf(item);
  const crowded =
    input.waysOut === undefined || input.waysOut.length === 0
      ? NONE_CROWDED
      : crowdedOnWays(items, (asked, among) =>
          standingOnGround(asked, ground, footingWith(among), onItsOwn),
        );
  const scatter = standingOnGround(
    // #5242: no field wall behind a guard rail, where the walls are its own.
    inNorthAmerica(input.origin.latitude, input.origin.longitude)
      ? wallsClearOfRails(items, corridor, roadside)
      : items,
    ground,
    footingWith(crowded),
    onItsOwn,
    BOUNDARY_RUNS,
    SCATTER_SLOPES,
  );
  // #4919: and on the way to a finish, a stretch of the plants' ground past it.
  const settling = [
    input.profile,
    input.origin,
    seed,
    input.landClass ?? NO_LAND_CLASS,
    riderDistance,
  ] as const;
  settlePastTheFinish(...settling);
  // #4810: or of the village about to come into view, where one may be drawn.
  if ((input.structureItems ?? STRUCTURE_MAX_ITEMS) > 0) settleHousesAhead(...settling);
  // #4810: and the streets as they are drawn, with no front path to an empty
  // plot, and one walked to the foot of the steps of a house on a base. What is
  // kept off the streets is kept off every path of them, above.
  // #4560: and with no tail in the air.
  const inView =
    shortened === roadStreets
      ? streets
      : streets.map((street) => shortened[roadStreets.indexOf(street)] ?? street);
  const drawnStreets = withoutEmptyPlots(inView, [
    ...houseFloors(...settling),
    // Two ways plan one village's plots a hand apart, and one of the two may stand.
    ...emptiedOnWays
      .filter(
        ({ x, z, kind }) =>
          !scatter.some(
            (item) => item.kind === kind && Math.abs(item.x - x) < 1 && Math.abs(item.z - z) < 1,
          ),
      )
      .map(({ x, z }) => ({ x, z, floor: Number.NaN })),
  ]);
  return {
    // #1549: the ride's mapped buildings, and where the rider is among them.
    ...(input.mappedBuildings === undefined
      ? {}
      : {
          mappedBuildings: mappedInView(
            input.mappedBuildings,
            corridor,
            riderDistance,
            input.mappedBranches,
          ),
        }),
    ...(input.storedShade === undefined ? {} : { storedShade: input.storedShade }),
    corridor,
    // The camera follows the rider sideways — their drawn place, not the line's
    // — so the rider stays where `camera.ts` §`riderFrameBox` says they are.
    camera,
    markers: riders.map((rider) => rider.marker),
    // Recomputed per frame rather than cached against the profile: it is two
    // bounded passes over at most `WORLD_SAMPLE_LIMIT` samples, and a cache
    // keyed on a profile is a second source of truth that a route change has
    // to remember to clear. `world.ts` says what the bound buys.
    // #3336: a route drawn past its end keeps the route's own.
    world: worldStyle(routeOf(input.profile)),
    // #2685: the golf courses' and cemeteries' ground and what stands on it,
    // round the camera, stood on this frame's ground as the scenery is.
    ...(input.worldCorridor === undefined || input.parkDressingOff === true
      ? {}
      : { parkDressing: parkDressing(input, input.worldCorridor, seed, camera, ground) }),
    // #3278: the cars parked on the mapped driveways, aprons and side streets
    // about the road ahead of the rider — scenery, and none in a Delivery round.
    ...(parked === undefined ? {} : { parkedCars: parked }),
    // #3283: and the cars driving on the road, clear of the rider, the other
    // cyclists and every parked car this frame draws. #4363: and of every
    // other rider it draws, and every cyclist, along the ways out too.
    ...movingCarsOf(
      movingCarsClearOf(
        placedMovingCars(input, corridor, riders, ground, cyclists),
        parked?.cars ?? [],
      ),
    ),
    // #4642: the tufts, flowers, leaves and stones beside the road, on a rung
    // that draws them — scenery, which nothing but the drawing reads.
    ...(input.groundCover === true
      ? {
          groundCover: groundCover(input, seed, riderDistance, walked, clearOfBuilt, boundaryNear),
        }
      : {}),
    // #3286: the cows and sheep on the mapped fields (and, #4366, open rural
    // ground) and the bales on the mapped farmland about the road ahead —
    // scenery, stood on this frame's ground.
    ...(input.worldCorridor === undefined || input.fieldLifeOff === true
      ? {}
      : { fieldLife: fieldLife(input, input.worldCorridor, seed, riderDistance, ground) }),
    // #2099, #2761, #3319's review: the scenery stood on this frame's ground, above.
    scatter,
    // #4774: and the slope each wall, hedge and fence of it is drawn along.
    scatterSlopes: SCATTER_SLOPES.values,
    // #966: the billboards in view, out of the structures' budget.
    billboards,
    // #2389: and the course dressing in view.
    dressing,
    // #3279: the road signs, worked out above for the lights to stand clear of.
    signs,
    // #4365: the traffic lights where the map has signals near the route,
    // along this frame's road, off its side roads, its driveways and what
    // else stands beside it — scenery, which nothing but the drawing reads.
    ...(input.worldCorridor === undefined
      ? {}
      : {
          signalPosts: nearestTrafficLights(
            trafficLightsClearOf(
              trafficLightsAt(
                input.profile,
                input.origin,
                seed,
                input.worldCorridor,
                (corridor.centre[0] as CorridorPoint).along,
                (corridor.centre[corridor.centre.length - 1] as CorridorPoint).along,
                input.landClass ?? NO_LAND_CLASS,
              ),
              sideRoads,
              SCENERY_CLEARANCE,
              input.mappedBuildings,
              // #4369's review: and none inside anything else this frame stands beside the road.
              {
                signs,
                streets,
                markerPosts,
                guardRails: roadside.rails,
                parkedCars: parked?.cars,
                scatter,
              },
              riderDistance,
            ),
            riderDistance,
          ),
        }),
    sideRoads,
    streets: drawnStreets,
    // #4645: and the route's own lamps and benches, clear of what is built,
    // and none behind a guard rail, where a bench would face its back. #4876:
    // and no bench across the road from one either, whose view would be the rail.
    ...(composed === undefined
      ? {}
      : {
          setOut: composed.furniture.filter(
            (piece) =>
              !roadside.railedAt(piece.along, piece.side) &&
              !(
                piece.kind === 'bench' && roadside.railedAt(piece.along, piece.side === 1 ? -1 : 1)
              ) &&
              clearOfBuilt(piece.x, piece.z, COMPOSED_FURNITURE_METRES / 2),
          ),
        }),
    // #3052: an open-world ride's street names, on their streets' surfaces.
    // #3107: carried on EVERY frame of a ride that may name a street, the
    // ones with no name in sight too (an empty view), so the renderer knows
    // from the ride's first frame to make the names' belt ready
    // (`three-renderer.ts` §`StreetNameBelt`) and not on the frame the first
    // name comes into view.
    ...(input.streetNames === undefined
      ? {}
      : {
          streetNames: streetNamesInView(
            input.streetNames,
            (riders[0] as PlacedRider).marker,
            riderDistance,
            streetSurfaceAt(input, seed, ground),
            // #3261's tablet checks: a route ride's labels drawn on the
            // rider's own pass only, on the road's own height at their route
            // distance, as a nearby street stands.
            // #3374: and none under another pass's road this frame draws.
            routeLabelRoad(input, seed, corridor),
          ),
        }),
    // #2972: the corridor's mapped footways drawn as surfaces round the camera,
    // off those streets' pavements (#1620), and a zebra where one crosses the road.
    footways,
    // #3284: the guard rails and marker posts on the open road, broken at
    // every side road, footway and field gate, and none along a kerb.
    guardRails: roadside.rails,
    markerPosts,
    // #1541: the people on those streets' pavements and the corridor's
    // footways, near the rider, at the ride's own clock.
    // #1619: and off the side roads, drawn or mapped, as off the road.
    // #2728: each on the ground drawn under them, and nobody on the drawn water.
    // #3285: and the still people — on the benches, behind the lines' barriers
    // and at the shop fronts — inside the same budget.
    // #4810: and nobody on the front path of an empty plot.
    people: people(
      input,
      drawnStreets,
      camera,
      seed,
      nearby.length === 0
        ? sideRoads
        : [
            ...crossSideRoads,
            ...crossings.roads,
            // #1619, #3253: the track keeps people off it with a street in view too.
            ...railway,
            ...withinPeopleReach(nearby, camera),
          ],
      ground,
      lines,
    ),
    // #2722, #3095: and the other cyclists on the road and its ways out.
    ...cyclistsOf(cyclists),
    terrain: {
      mesh: ground,
      // #4065: and no hill where the map's open water runs on past the ground.
      horizon: horizonRelief(
        input.profile,
        input.origin,
        seed,
        input.landClass ?? NO_LAND_CLASS,
        camera,
      ),
      // #2699: and each overpass's embankment, in the ground's own material.
      embankments: crossings.embankments,
    },
    // #459. The waterways are found once per route (`waterways.ts` §`computed`)
    // and the surfaces and bridges built for this stretch of it, from the same
    // corridor the ground and the road are built from.
    // #2661: and the mapped streets crossing over or under the route, with them.
    // #2974: and the channels beside the road laid on this frame's ground,
    // and the mapped pools round the camera.
    water: water(input, corridor, ways, streamBridgesOpen, crossings, nearby, ground, camera, seed),
    lines,
  };
}

/** No side roads: a frame with no nearby street. */
const NO_SIDE_ROADS: readonly SideRoad[] = [];

/**
 * How far past {@link PEOPLE_FAR_METRES} of the camera a nearby street still
 * reaches the people, in metres: **64** — `people.ts` §`besideSideRoads` files
 * a segment in every 32 m cell within its half-width and a margin of it, and
 * reads only the cell a person stands in, so a segment farther than this
 * shares a cell with nobody drawn.
 */
const PEOPLE_STREET_SLACK_METRES = 64;

/**
 * The nearby streets within reach of anyone drawn — #2973: `people.ts`
 * §`besideSideRoads` files every segment it is handed, once for the same
 * roads in the same order and again when they change (§`filedSideRoads`,
 * #4709), and a town's streets out to the fog are thousands; the people are
 * all within {@link PEOPLE_FAR_METRES} of the camera, so the rest change
 * nobody's place.
 */
function withinPeopleReach(
  roads: readonly SideRoad[],
  camera: { readonly x: number; readonly z: number },
): readonly SideRoad[] {
  const reach = PEOPLE_FAR_METRES + PEOPLE_STREET_SLACK_METRES;
  return roads.filter((road) => {
    const s = road.segments;
    for (let at = 0; at + 1 < s.length; at += 2) {
      if (Math.hypot((s[at] as number) - camera.x, (s[at + 1] as number) - camera.z) <= reach) {
        return true;
      }
    }
    return false;
  });
}

/** How far off the road's middle somebody is still on one side of it, metres: as far as a front door. */
const BESIDE_ROAD_METRES = 20;

/**
 * The people a frame draws — #1541 (`people.ts`): on the frame's village
 * streets and the corridor's footways, around the rider's drawn place, at the
 * ride's own clock — the one #625's breath runs on, which a held ride holds.
 * Nobody where the rung draws nobody.
 */
function people(
  input: SceneInput,
  streets: readonly VillageStreet[],
  camera: CameraPose,
  seed: number,
  sideRoads: readonly SideRoad[],
  ground: TerrainMesh,
  stands: readonly PlacedStand[],
): PeopleInView {
  const near = input.people ?? 0;
  if (near <= 0) return NO_PEOPLE;
  const { profile, origin } = input;
  const land = input.landClass ?? NO_LAND_CLASS;
  const rule = input.peopleOnTheRoad !== true;
  const road = (x: number, z: number, reach: number): number =>
    distanceToDrawnRoad(profile, origin, x, z, reach);
  const lines = streets.flatMap((street) => streetWalks(street, road, rule));
  if (input.worldCorridor !== undefined) {
    // #1620: and the mapped footways off those streets' pavements, which walk them already.
    lines.push(
      ...clearOfPavements(footwayWalks(input.worldCorridor, profile, origin, land, rule), streets),
    );
  }
  // #2969: and both verges, on a level's round, which has neither.
  if (input.vergeWalkers === true) lines.push(...vergeWalks(profile, origin, road, rule));
  const seconds = ghostClock(input.state);
  const placed = peopleAt(lines, {
    x: camera.x,
    z: camera.z,
    seconds,
    near,
    rule,
    // #1619: nobody on a side road this frame draws, either.
    road: besideSideRoads(road, sideRoads),
    ground: groundOf(profile, origin, seed, land),
    side: (x, z) => {
      const beside = nearestOnDrawnRoad(profile, origin, x, z, BESIDE_ROAD_METRES);
      return beside === undefined ? undefined : beside.lateral < 0 ? -1 : 1;
    },
    // #3285: and the people who are not walking, counted in the same budget.
    still: stillPeopleAt(
      [
        benchSitters(streets),
        gantrySpectators(stands),
        shopStanders(input.mappedBuildings?.plans ?? NO_PLANS),
      ],
      { x: camera.x, z: camera.z, seconds },
    ),
  });
  // #2728: a person's `y` is `terrainHeightAt`'s at the stretch of road they are
  // nearest, read at their line's points and carried straight between them. The
  // drawn ground is neither: another leg's seam (#2101), a fold, a dip between two
  // points of a long straight footway. On the owner's coast people walked in the sky,
  // so each stands on the highest triangle drawn under them, as the scenery does
  // since #2101, and nobody stands where no ground is drawn or on the drawn water.
  // A village's pavement and front paths are drawn at their own tops, which their
  // walkers' `y` already is, so only a mapped footway's walkers are stood.
  if (placed.near.length + placed.far.length === 0) return placed;
  const ways = waterways(profile, seed, land);
  const dry = (person: Person): boolean => {
    if (ways.lakes.length + ways.crossings.length === 0) return true;
    const beside = nearestOnDrawnRoad(
      profile,
      origin,
      person.x,
      person.z,
      // Nobody is drawn beyond this of the camera, so nobody is farther from the road.
      PEOPLE_FAR_METRES,
    );
    return beside === undefined || !onOpenWater(ways, profile, beside.along, beside.lateral);
  };
  // #4560: nor on the tail cut off a pavement, whose walk is still the whole street's.
  const standing = (person: Person): boolean =>
    dry(person) && (person.on !== 'pavement' || offCutTails([person], streets).length > 0);
  return {
    ...placed,
    near: stood(placed.near, standing, ground),
    far: stood(placed.far, standing, ground),
  };
}

/**
 * How far from the walk of a pavement what stands on it is, at most, in metres:
 * **5** — #4560: a tree in the verge behind a city's is under 4 m.
 */
const ON_A_PAVEMENT_METRES = 5;

/** `items` without any on the tail cut off one of `streets`; `items` itself where none is cut. */
function offCutTails<Item extends { readonly x: number; readonly z: number }>(
  items: readonly Item[],
  streets: readonly VillageStreet[],
): readonly Item[] {
  const cut = streets.filter(({ cutAt }) => cutAt !== undefined);
  if (cut.length === 0) return items;
  return items.filter(
    ({ x, z }) => !cut.some((street) => onCutTail(street, x, z, ON_A_PAVEMENT_METRES)),
  );
}

/** #2728: `people` kept off the drawn water (and off any other place `dry` refuses), and a mapped footway's walkers stood on the drawn ground. @see people */
function stood(
  people: readonly Person[],
  dry: (person: Person) => boolean,
  ground: TerrainMesh,
): readonly Person[] {
  const kept = people.filter(dry);
  const onStreets = kept.filter((person) => STREET_WALKS.has(person.on));
  if (onStreets.length === kept.length) return kept;
  const footways = standingOnGround(
    kept.filter((person) => !STREET_WALKS.has(person.on)),
    ground,
    // #3285: a shop front's stander on its apron, which is laid that far over the ground.
  ).map((person) =>
    person.on === 'shop-front' ? { ...person, y: person.y + APRON.lift } : person,
  );
  // Back in the order `peopleAt` gave, nearest first.
  return [...onStreets, ...footways].sort((a, b) => a.distance - b.distance);
}

/**
 * What a village's street draws its walkers on, at its own top — and, since
 * #3285, its benches' sitters, whose `y` is the pavement the bench stands on. @see stood
 */
const STREET_WALKS: ReadonlySet<Person['on']> = new Set<Person['on']>([
  'pavement',
  'door-path',
  'bench',
]);

/** No mapped building: a ride with none. */
const NO_PLANS: readonly FootprintPlan[] = [];

/**
 * How far behind a city centre's kerb its pavement's back is, and a hand, in
 * metres: a parked car stands behind it. @see parkedCars
 */
const CITY_PAVEMENT_CLEAR_METRES = CITY_PAVEMENT_WIDTH_METRES + 0.2;

/** How much of a parked car's clearance from the road is verge, in metres: **1**. @see parkedCars */
const PARKED_VERGE_METRES = 1;

/**
 * How far a place is from the middle of ANY stretch of the ridden road, as a
 * parked car is kept off it — #3278: the drawn road's own distance, less a
 * city centre's pavement where one is laid on that side (`streets.ts`
 * §`cityPavementOn`, #1637), which is 3.5 m against the metre of verge a car
 * otherwise keeps. So a car stands behind a city's pavement and not on it.
 * With no urban class there is no city centre, and it is
 * `road-grid.ts` §`distanceToDrawnRoad` exactly; `sides` is read only with one.
 */
export function roadBehindPavements(
  profile: RouteProfile,
  origin: CorridorOrigin,
  urban: UrbanClassMap | undefined,
  sides: () => PavementSides,
): (x: number, z: number, reach: number) => number {
  if (urban === undefined) {
    return (x, z, reach) => distanceToDrawnRoad(profile, origin, x, z, reach);
  }
  const mapped = sides();
  return (x, z, reach) => {
    const beside = nearestOnDrawnRoad(profile, origin, x, z, reach + CITY_PAVEMENT_CLEAR_METRES);
    if (beside === undefined) return Number.POSITIVE_INFINITY;
    return cityPavementOn(profile, urban, mapped, beside.along, beside.lateral < 0 ? -1 : 1)
      ? beside.distance - (CITY_PAVEMENT_CLEAR_METRES - PARKED_VERGE_METRES)
      : beside.distance;
  };
}

/** The last answer {@link parkedCars} gave, and everything it was asked with. */
let lastParked:
  | {
      readonly profile: RouteProfile;
      readonly corridor: WorldCorridor;
      readonly buildings: MappedBuildings | undefined;
      readonly streets: NearbyStreets;
      readonly seed: number;
      readonly cellX: number;
      readonly cellZ: number;
      readonly view: ParkedCarsInView;
    }
  | undefined;

/**
 * The parked cars in reach — #3278 (`parked-cars.ts`), chosen about the road
 * {@link PARKED_CAR_AHEAD_METRES} ahead of the rider: the road and not the
 * camera, so a lane change, the eye's sway and a bend's look-ahead move
 * nothing. Asked again only when that place enters another
 * {@link PARKED_CAR_CELL_METRES} cell, or the road, the corridor, the
 * buildings or the streets read are not the ones it was last asked with;
 * every frame between is the last answer.
 *
 * WHICH of them have their wheels is said every frame, about the rider's own
 * place on the road (`parked-cars.ts` §`parkedCarsSeenFrom`): the place asked
 * about is 40 m up the road, and on a street with more cars than the near
 * cap the wheels went to the cars up there and not to the one beside the
 * rider. That is a distance a car and no planning; it hands back the list it
 * was handed until a car's level changes, so every frame between hands the
 * view the same object and its belt rebuilds nothing.
 *
 * #4720: a plan stands each car on the ground THIS frame draws, which begins
 * `terrain.ts` §`VIEW_BEHIND_METRES` behind the rider. A car the ground's
 * near end has passed keeps the height and the pitch the plan before gave it
 * (`parked-cars.ts` §`parkedCarsStoodAsBefore`), and is not stood again at
 * the height of the ground's edge, which moves on with the rider. Only from
 * a plan of the same road, corridor, buildings, streets and seed: another
 * ride's cars stand on another ground.
 * @see SceneFrame.parkedCars
 */
function parkedCars(
  input: SceneInput,
  corridor: WorldCorridor,
  streets: NearbyStreets,
  seed: number,
  riderDistance: number,
  drawn: TerrainMesh,
): ParkedCarsInView {
  const buildings = input.mappedBuildings;
  if ((buildings?.plans.length ?? 0) === 0 && streets.pieces.length === 0) return NO_PARKED_CARS;
  const about = drawnRoadPosition(
    input.profile,
    input.origin,
    riderDistance + PARKED_CAR_AHEAD_METRES,
  );
  const cellX = Math.floor(about.x / PARKED_CAR_CELL_METRES);
  const cellZ = Math.floor(about.z / PARKED_CAR_CELL_METRES);
  // The rider's place on the road, and not the camera's: a lane change moves no wheel.
  const rider = drawnRoadPosition(input.profile, input.origin, riderDistance);
  const last = lastParked;
  // The plan before this one, where it was of this ride.
  const before =
    last !== undefined &&
    last.profile === input.profile &&
    last.corridor === corridor &&
    last.buildings === buildings &&
    last.streets === streets &&
    last.seed === seed
      ? last
      : undefined;
  if (before?.cellX === cellX && before.cellZ === cellZ) {
    const seen = parkedCarsSeenFrom(before.view, rider.x, rider.z);
    if (seen !== before.view) lastParked = { ...before, view: seen };
    return seen;
  }
  const { profile, origin } = input;
  const land = input.landClass ?? NO_LAND_CLASS;
  // #4349: on the side streets as they are drawn, on this frame's ground.
  const ground = drawnStreetGround(routeGround(profile, origin, seed, land), drawn);
  const planned = parkedCarsAt(
    {
      seed,
      plots: buildings?.plans ?? [],
      radii: buildings?.radii ?? [],
      pieces: streets.pieces,
      streets: corridor.streets,
      paths: corridor.paths,
      // An open-world ride may ride any street next: no car at a kerb there.
      kerbs: sceneryAnchor(profile) === undefined,
      road: roadBehindPavements(
        profile,
        origin,
        // #1637: fixed at the press, so a lookup — as `streetsAt` is handed it.
        urbanOfTown(input.mappedTown, profile),
        (): PavementSides => pavementSides(corridor, profile, origin),
      ),
      ground: (x, z) => ground.about(x, z),
    },
    about.x,
    about.z,
  );
  // #4720: a car this frame draws no ground under stands as the plan before stood it.
  const stood = parkedCarsStoodAsBefore(
    planned,
    before?.view,
    (x, z) => !Number.isNaN(groundHeightReader(drawn)(x, z)),
  );
  const view = parkedCarsSeenFrom(stood, rider.x, rider.z);
  lastParked = { profile, corridor, buildings, streets, seed, cellX, cellZ, view };
  return view;
}

/** The ride {@link groundCover}'s chunks were planned for (its seed is read off its profile), the chunks, and the last list. */
let lastCover:
  | {
      readonly profile: RouteProfile;
      readonly land: LandClassMask;
      readonly buildings: MappedBuildings | undefined;
      readonly town: MappedTown | undefined;
      /** The mapped footways it was kept off: another map's, or none, is another plan. */
      readonly footways: FootwayGround | undefined;
      readonly chunks: Map<number, CoverChunk>;
      list: CoverList;
    }
  | undefined;

/**
 * The ground cover about the rider — #4642 (`ground-cover.ts`): the pieces of
 * every length of road in reach, each length planned ONCE, when it first
 * comes into reach, and kept for as long as it stays there. The list is made
 * again only when the rider enters another length, so every frame between
 * hands the view the same object and its belt rewrites nothing but heights.
 *
 * A piece is kept off this frame's surfaces by the functions the trees are
 * kept off them by: `clearOfBuilt` ({@link scenery}), the corridor's footways
 * and the streets' paving (`walked`), the water beside the road and every
 * pass of the road itself. A length is planned while it is still further
 * than any of its pieces is drawn, where the frame already carries what
 * stands beside it: so `boundaryNear` ({@link scenery}), which moves a piece
 * to the foot of a fence, a hedge, a wall or a post the frame carries, is
 * asked about a length once, too.
 * @see SceneFrame.groundCover
 */
function groundCover(
  input: SceneInput,
  seed: number,
  riderDistance: number,
  walked: WalkedGround | undefined,
  clearOfBuilt: (x: number, z: number, radius: number) => boolean,
  boundaryNear: (x: number, z: number, reach: number) => CoverBoundaryFoot | undefined,
): GroundCoverInView {
  const { profile, origin } = input;
  const land = input.landClass ?? NO_LAND_CLASS;
  if (
    lastCover === undefined ||
    lastCover.profile !== profile ||
    lastCover.land !== land ||
    lastCover.buildings !== input.mappedBuildings ||
    lastCover.town !== input.mappedTown ||
    lastCover.footways !== walked?.footways
  ) {
    lastCover = {
      profile,
      land,
      buildings: input.mappedBuildings,
      town: input.mappedTown,
      footways: walked?.footways,
      chunks: new Map(),
      list: NO_COVER,
    };
  }
  const cover = lastCover;
  const riderChunk = coverChunkAt(profile, riderDistance);
  if (cover.list !== NO_COVER && cover.list.riderChunk === riderChunk) {
    return { list: cover.list, riderAlong: riderDistance };
  }
  const ways = waterways(profile, seed, land);
  const ground: CoverGround = {
    profile,
    origin,
    seed,
    land,
    road: (x, z, reach) => distanceToDrawnRoad(profile, origin, x, z, reach),
    clear: (x, z, radius, along, lateral) =>
      !inWater(ways, profile, along, lateral) &&
      (walked === undefined ||
        (walked.footways.distance(x, z, radius) >= radius &&
          distanceToStreetPaving(walked.streets, x, z, radius) >= radius)) &&
      clearOfBuilt(x, z, radius),
    boundary: boundaryNear,
    ...(walked === undefined || !walked.footways.any
      ? {}
      : { path: (x, z, reach) => walked.footways.distance(x, z, reach) }),
  };
  const [first, last] = coverChunksAbout(riderChunk);
  for (const index of cover.chunks.keys()) {
    if (index < first || index > last) cover.chunks.delete(index);
  }
  cover.list = coverList(riderChunk, (index) => {
    let chunk = cover.chunks.get(index);
    if (chunk === undefined) {
      chunk = coverChunk(ground, index);
      cover.chunks.set(index, chunk);
    }
    return chunk;
  });
  return { list: cover.list, riderAlong: riderDistance };
}

/** The last answer {@link fieldLife} gave, and everything it was asked with. */
let lastFieldLife:
  | {
      readonly profile: RouteProfile;
      readonly corridor: WorldCorridor;
      readonly land: LandClassMask;
      readonly seed: number;
      readonly cellX: number;
      readonly cellZ: number;
      readonly view: FieldLifeInView;
    }
  | undefined;

/**
 * The cows, sheep and bales in reach — #3286 (`field-life.ts`), chosen about
 * the road {@link FIELD_LIFE_AHEAD_METRES} ahead of the rider, its animals'
 * levels from the rider's own place on the road, and each stood on the
 * frame's drawn ground (none where it has none). Asked again only when that
 * place enters another {@link FIELD_LIFE_CELL_METRES} cell, or the road, the
 * corridor or the land mask are not the ones it was last asked with; every
 * frame between hands the view the same answer, so its belt rebuilds nothing.
 * @see SceneFrame.fieldLife
 */
function fieldLife(
  input: SceneInput,
  corridor: WorldCorridor,
  seed: number,
  riderDistance: number,
  ground: TerrainMesh,
): FieldLifeInView {
  const { profile, origin } = input;
  const land = input.landClass ?? NO_LAND_CLASS;
  const about = drawnRoadPosition(profile, origin, riderDistance + FIELD_LIFE_AHEAD_METRES);
  const cellX = Math.floor(about.x / FIELD_LIFE_CELL_METRES);
  const cellZ = Math.floor(about.z / FIELD_LIFE_CELL_METRES);
  const last = lastFieldLife;
  if (
    last !== undefined &&
    last.profile === profile &&
    last.corridor === corridor &&
    last.land === land &&
    last.seed === seed &&
    last.cellX === cellX &&
    last.cellZ === cellZ
  ) {
    return last.view;
  }
  const rider = drawnRoadPosition(profile, origin, riderDistance);
  const planned = fieldLifeAt(
    {
      seed,
      landUse: corridor.landUse,
      land,
      buildings: corridor.buildings,
      streets: corridor.streets,
      paths: corridor.paths,
      road: (x, z, reach) => distanceToDrawnRoad(profile, origin, x, z, reach),
    },
    about.x,
    about.z,
    rider.x,
    rider.z,
  );
  const stood =
    planned.pieces.length === 0
      ? planned.pieces
      : withStrideRise(standingOnGround(planned.pieces, ground), ground);
  const view = stood.length === 0 ? NO_FIELD_LIFE : { pieces: stood };
  lastFieldLife = { profile, corridor, land, seed, cellX, cellZ, view };
  return view;
}

/**
 * Each animal's stride stood on the frame's ground too — #4388: the drawn
 * ground at the end of its stride (`field-life.ts` §`FieldLife.stride`), as
 * {@link FieldLife.rise} above the ground under it, so an animal that steps
 * on a slope keeps its hooves on it. Exported for `field-life-scene.test.ts`,
 * which asks it of a stride off the mesh's edge.
 *
 * ⚠️ **An animal whose stride ends where this frame draws no ground is not
 * drawn at all — #4413**, as one whose middle stands on none is not
 * (`landform.ts` §`standingOnGround`). It used to be kept with its stride
 * dropped, and that made the stride depend on which frame planned it: the
 * drawn ground moves with the rider, so a re-plan at the next cell
 * (`fieldLife`) could drop the stride of an animal the last plan let step,
 * and one standing at the far end of its step jumped back a whole stride.
 * Now a drawn animal's stride is always the one `field-life.ts` granted, a
 * function of the map and its hash alone, and a re-plan moves it only as far
 * as the drawn ground under it moves: the same as any animal standing still.
 * What it costs is an animal at the very edge of the drawn ground, facing
 * off it, gone a step sooner than its middle would take it: behind the rider
 * as the ground behind them is let go, or on the far edge of the world.
 */
export function withStrideRise(
  pieces: readonly FieldLife[],
  ground: TerrainMesh,
): readonly FieldLife[] {
  const ends = pieces.flatMap((piece) =>
    (piece.stride ?? 0) > 0
      ? [
          {
            of: piece,
            ...fieldAnimalPlace(
              { ...piece, y: 0 },
              { ahead: piece.stride as number, rise: 0, turn: 0 },
            ),
          },
        ]
      : [],
  );
  if (ends.length === 0) return pieces;
  const stoodEnds = new Map(standingOnGround(ends, ground).map((end) => [end.of, end.y]));
  return pieces.flatMap((piece) => {
    if ((piece.stride ?? 0) <= 0) return [piece];
    const end = stoodEnds.get(piece);
    return end === undefined ? [] : [{ ...piece, rise: end - piece.y }];
  });
}

/** The golf courses and cemeteries in reach — #2685. @see SceneFrame.parkDressing */
function parkDressing(
  input: SceneInput,
  corridor: WorldCorridor,
  seed: number,
  camera: CameraPose,
  ground: TerrainMesh,
): ParkDressingInView {
  const view = parkDressingInView(
    corridor,
    input.profile,
    input.origin,
    seed,
    input.landClass ?? NO_LAND_CLASS,
    camera.x,
    camera.z,
  );
  if (view.pieces.length === 0) return view;
  // #2688: stood on the ground, and a pitch's lines laid along it in pieces.
  const stood = laidAlongTheGround(view.pieces, ground);
  // `standingOnGround` hands back a new array every call; the belt re-composes
  // and re-uploads its matrices whenever the array it is given changes. So keep
  // returning the last frame's pieces while the same view stands at the same
  // heights — the common case — and only a real change reaches the belt.
  const held = lastStood;
  if (held !== undefined && held.source === view.pieces && sameStanding(held.pieces, stood)) {
    return { pieces: held.pieces, ground: view.ground };
  }
  lastStood = { source: view.pieces, pieces: stood };
  return { pieces: stood, ground: view.ground };
}

/** The last frame's park pieces, stood on the ground. @see parkDressing */
let lastStood:
  | { readonly source: ParkDressingInView['pieces']; readonly pieces: ParkDressingInView['pieces'] }
  | undefined;

function sameStanding(
  before: ParkDressingInView['pieces'],
  after: ParkDressingInView['pieces'],
): boolean {
  if (before.length !== after.length) return false;
  for (let index = 0; index < after.length; index += 1) {
    const a = before[index]!;
    const b = after[index]!;
    if (a.x !== b.x || a.y !== b.y || a.z !== b.z || a.tilt !== b.tilt) return false;
  }
  return true;
}

/** The frame's cyclists, where there are any: a frame with none carries no key for them. */
function cyclistsOf(cyclists: readonly SceneryCyclist[]): { cyclists?: readonly SceneryCyclist[] } {
  return cyclists.length === 0 ? {} : { cyclists };
}

/**
 * Which other cyclists a frame may carry — #2722: the ride says it may, its
 * rung draws people, and nothing on the road means something. #4363: beside
 * the pacer every kind, and in a group ride only those coming the other way.
 * @see SceneInput.sceneryCyclists
 */
function sceneryCyclistsAllowed(input: SceneInput): 'every' | 'oncoming' | 'none' {
  if (
    input.sceneryCyclists !== true ||
    !((input.people ?? 0) > 0) ||
    input.ghost !== undefined ||
    input.remoteRiders !== undefined
  ) {
    return 'none';
  }
  if (input.raceBots === undefined && input.steeredLateral === undefined) return 'every';
  return input.groupRide === true ? 'oncoming' : 'none';
}

/** Whether a frame that allows `allowed` may draw an encounter of `kind`. */
function cyclistKindAllowed(
  allowed: ReturnType<typeof sceneryCyclistsAllowed>,
  kind: CyclistInReach['encounter']['kind'],
): boolean {
  return allowed === 'every' || (allowed === 'oncoming' && kind === 'oncoming');
}

/**
 * The other cyclists a frame draws — #2722 (`scenery-cyclists.ts`): each
 * encounter's cyclist in reach of the rider's DRAWN place and on the corridor
 * this frame built, nearest first, put across the road clear of the rider —
 * #4363: of every rider the frame draws, the pacer and a group's bots too —
 * and of each one placed before it, and on the road as a rider's marker is
 * (`markerAt`, on the same line). An oncoming one faces against the road and
 * leans its own way. Only after the riders are placed, and from their places
 * (`riders`, {@link placedRiders}' on the same corridor), so a cyclist never
 * moves the rider.
 *
 * Its own export for {@link placedRiders}' reason: a test sweeping thousands
 * of rider positions places them without building the scenery.
 * `scenery-cyclists.test.ts` checks that it and `sceneFrame` agree.
 */
export function placedCyclists(
  input: SceneInput,
  corridor: RoadCorridor,
  riders: readonly PlacedRider[],
): readonly SceneryCyclist[] {
  const allowed = sceneryCyclistsAllowed(input);
  if (allowed === 'none') return [];
  const riderDistance = drawnRider(input).distance;
  const seed = scatterSeed(input.profile);
  const { centre } = riddenRoad(corridor);
  const first = centre[0];
  const last = centre[centre.length - 1];
  const rider = riders[0];
  if (first === undefined || last === undefined || rider === undefined) return [];
  const town = townAt(input.profile, seed, input.mappedTown?.urban ?? NO_URBAN_CLASS);
  const line =
    input.centreline === true ? undefined : (easingLine(input) ?? racingLine(input.profile));
  // #4363: clear of every rider the frame draws, where each is drawn.
  const placed: { readonly along: number; readonly lateral: number }[] = riders.map((each) => ({
    along: each.along,
    lateral: each.lateral,
  }));
  const cyclists: SceneryCyclist[] = [];
  for (const each of cyclistsInReach(input.profile, seed, town, riderDistance)) {
    if (!cyclistKindAllowed(allowed, each.encounter.kind)) continue;
    if (each.along < first.along || each.along > last.along) continue;
    const { encounter } = each;
    const lateral = clearLateral(
      encounter.lane,
      placed.map((other) => ({ gap: each.along - other.along, lateral: other.lateral })),
      BICYCLE_LENGTH_METRES,
    );
    placed.push({ along: each.along, lateral });
    cyclists.push(cyclistOn(corridor, line, each, lateral, input.state.ride.speed));
  }
  return cyclists;
}

/** One encounter's cyclist, drawn on `corridor` at `lateral` across it. @see placedCyclists */
function cyclistOn(
  corridor: RoadCorridor,
  line: RacingLine | undefined,
  each: CyclistInReach,
  lateral: number,
  rideSpeed: number,
): SceneryCyclist {
  const { encounter } = each;
  const oncoming = encounter.kind === 'oncoming';
  const speed = encounter.pace * rideSpeed;
  const bend = line === undefined ? 0 : leanAt(line, each.along, speed);
  const marker = markerAt(
    corridor,
    each.along,
    'bot',
    { metres: lateral, rate: 0 },
    { bicycle: 0, body: 0 },
    line,
    { pedalling: 0, rideSeconds: 0 },
  );
  return {
    kind: encounter.kind,
    x: marker.x,
    y: marker.y,
    z: marker.z,
    headingX: oncoming ? -marker.headingX : marker.headingX,
    headingZ: oncoming ? -marker.headingZ : marker.headingZ,
    // Into the bend on the road, which is the other way by an oncoming one's own right.
    lean: oncoming ? -bend : bend,
    crankAngle: simulatedCrankAngle(each.ridden),
    wheelAngle: wheelAngle(each.ridden),
    lateral,
    along: each.along,
    look: cyclistLook(encounter.key),
  };
}

/** The frame's moving cars, where there are any: a frame with none carries no key for them. */
function movingCarsOf(cars: readonly MovingCar[]): { movingCars?: readonly MovingCar[] } {
  return cars.length === 0 ? {} : { movingCars: cars };
}

/**
 * Whether a frame may carry moving cars — #3283: the ride says so, it is a
 * route ride with map data and not an open-world view, its rung draws people,
 * and nothing on the road means something. #4363: the pacer may ride with
 * them, and of the rides that draw bots or steer the rider, a group ride
 * and, since #4554, a Delivery round that hands its own. @see SceneInput.movingCars
 */
function movingCarsAllowed(
  input: SceneInput,
): input is SceneInput & { readonly worldCorridor: WorldCorridor } {
  return (
    input.movingCars === true &&
    input.worldCorridor !== undefined &&
    sceneryAnchor(input.profile) === undefined &&
    (input.people ?? 0) > 0 &&
    input.ghost === undefined &&
    input.remoteRiders === undefined &&
    ((input.raceBots === undefined &&
      (input.steeredLateral === undefined || input.roundTraffic !== undefined)) ||
      input.groupRide === true)
  );
}

/**
 * What one ride remembers of its moving cars from one frame to the next —
 * #4363. Made by {@link movingCarMemory}, held by whoever draws the ride
 * (`GameView`, one a ride) and handed in as {@link SceneInput.movingCarMemory}
 * on each of its frames; never shared, so one caller's frames cannot change
 * another's. Read and written by {@link placedMovingCars} alone.
 */
export interface MovingCarMemory {
  held: HeldMovingCars | undefined;
}

/** What a {@link MovingCarMemory} holds, for the road it was held on. */
interface HeldMovingCars {
  readonly profile: RouteProfile;
  /**
   * The cars hidden, by the car (an oncoming car by its meeting point, a
   * crossing car by its junction on its lap): each stays hidden while it is
   * in reach, on every frame, so none comes back into view in the middle of
   * the road once whoever it was hidden for is out of its way.
   */
  readonly hidden: Set<string>;
  /**
   * Every oncoming car that has come into reach, and where on the route it
   * meets the rider, metres: any other is only now coming into view (#4374).
   */
  readonly met: Map<string, number>;
  /** The crossing cars on their path last frame, and how each was placed. @see crossingCarsHeld */
  crossing: ReadonlyMap<string, HeldCrossing>;
  /** The crossing cars that have left their path, or are held off it, by their junction. @see crossingCarsHeld */
  readonly gone: Map<string, number>;
  /** Last frame's rider's distance, the distance its crossing cars were placed by, and whether anybody else was on the road. */
  last: { readonly rider: number; readonly front: number; readonly shared: boolean } | undefined;
}

/** A crossing car on its path, as a ride's memory holds it. @see crossingCarsHeld */
interface HeldCrossing {
  /** The distance it was placed by last frame (`moving-cars.ts` §`crossingCarAt`). */
  readonly front: number;
  /** Whether it was kept for riders sharing the road (`moving-cars.ts` §`crossingCarKept`). */
  readonly shared: boolean;
  /** Its junction's route distance on its lap. */
  readonly junction: number;
}

/** A new ride's {@link MovingCarMemory}: nothing held yet. */
export function movingCarMemory(): MovingCarMemory {
  return { held: undefined };
}

/** What `memory` holds for `profile`, afresh where it held another road's or none. */
function heldFor(memory: MovingCarMemory, profile: RouteProfile): HeldMovingCars {
  if (memory.held?.profile !== profile) {
    memory.held = {
      profile,
      hidden: new Set(),
      met: new Map(),
      crossing: new Map(),
      gone: new Map(),
      last: undefined,
    };
  }
  return memory.held;
}

/** A moving car placed, before the frame keeps the nearest: how near the rider, and which car it is. */
interface PlacedMovingCar {
  readonly car: MovingCar;
  readonly distance: number;
  readonly id: string;
  /** An oncoming car's own, for the look ahead. */
  readonly oncoming?: OncomingCar | undefined;
}

/**
 * Where across the road the pacer is drawn at each place, by `lineAt`, while
 * it holds its gap to the rider — #4363: {@link lateralOf}'s own rule, the
 * line less what it gives up as it comes level with the rider and moved to
 * the bot's side by as much, at the levelness it has now.
 */
function pacerLateralAt(lineAt: (along: number) => number, gap: number): (along: number) => number {
  const level = Math.min(
    1,
    Math.max(0, (BICYCLE_LENGTH_METRES + LEVEL_FADE_METRES - Math.abs(gap)) / LEVEL_FADE_METRES),
  );
  return (along) =>
    lineAt(along) * (1 - LINE_GIVEN_UP * level) + LEVEL_LANES.bot * SIDE_BY_SIDE_METRES * level;
}

/**
 * Hides the cars of `placed` that are in a drawn rider's way — #4363, the
 * owner's ruling of 2026-12-14: a car never looks like it runs over anyone.
 * An oncoming car is yet to pass another rider drawn in its way
 * (`moving-cars.ts` §`oncomingCarWillMeet`) — the pacer where its line, by
 * `lineAt`, will take it ({@link pacerLateralAt}); with `steered` (a group),
 * every rider, the rider too, in the lane they are in — or a car touches a
 * rider's or a cyclist's bicycle this frame (§`movingCarTouches`). The rider
 * of a ride that steers nobody is not looked ahead for: `moving-cars.ts`
 * §`oncomingCarKept` plans for their line. `lineAt` is absent where the
 * riders are drawn down the middle, with no line. Each car hidden is added to
 * `ids`, the ride's {@link HeldMovingCars.hidden} or one frame's own.
 */
function outOfTheWay(
  ids: Set<string>,
  placed: readonly PlacedMovingCar[],
  riders: readonly PlacedRider[],
  cyclists: readonly SceneryCyclist[],
  rider: number,
  steered: boolean,
  lineAt: ((along: number) => number) | undefined,
): void {
  for (const each of placed) {
    if (ids.has(each.id)) continue;
    const { oncoming } = each;
    const meets =
      oncoming !== undefined &&
      riders.some(
        (other, index) =>
          (steered || index > 0) &&
          oncomingCarWillMeet(
            oncoming,
            rider,
            other,
            steered || lineAt === undefined
              ? undefined
              : pacerLateralAt(lineAt, other.along - rider),
          ),
      );
    if (
      meets ||
      riders.some((other) => movingCarTouches(each.car, other.marker)) ||
      cyclists.some((cyclist) => movingCarTouches(each.car, cyclist))
    ) {
      ids.add(each.id);
    }
  }
}

/** The last ride's traffic settings, and everything they were read from. @see trafficOf */
let lastTraffic:
  | {
      readonly profile: RouteProfile;
      readonly corridor: WorldCorridor;
      readonly seed: number;
      readonly urban: UrbanClassMap;
      readonly setting: TrafficSettingAt;
      readonly town: TownAt;
    }
  | undefined;

/**
 * A ride's traffic settings and towns — #3283: one reading for the ride,
 * kept while the road, the corridor, the seed and the urban class are the
 * ones it was read from, so a stretch of road is read off the map once.
 */
function trafficOf(
  input: Pick<SceneInput, 'profile' | 'origin' | 'mappedTown'>,
  corridor: WorldCorridor,
  seed: number,
): { readonly setting: TrafficSettingAt; readonly town: TownAt } {
  const urban = input.mappedTown?.urban ?? NO_URBAN_CLASS;
  const last = lastTraffic;
  if (
    last !== undefined &&
    last.profile === input.profile &&
    last.corridor === corridor &&
    last.seed === seed &&
    last.urban === urban
  ) {
    return last;
  }
  const town = townAt(input.profile, seed, urban);
  const setting = trafficSettingAt(input.profile, input.origin, corridor, town);
  lastTraffic = { profile: input.profile, corridor, seed, urban, setting, town };
  return lastTraffic;
}

/**
 * The road a ride's moving cars drive on, for a Delivery round to plan its own
 * from — #4554 (`delivery/traffic.ts` §`TrafficRoad`): the same seed, settings,
 * towns and line {@link placedMovingCars} reads on an ordinary ride, so a round
 * only ever drops cars that ride would have (ADR 0114 D-2.6).
 *
 * ⚠️ The line is the DRAWN one ({@link easingLine}'s), not the racing line a
 * round's own riders take: the model drops a car by the line it is given, and
 * by the racing line a round had cars the ordinary ride does not. `GameView`
 * has it solved while the rider chooses (§`readsDrawnPath`).
 */
export function trafficRoadOf(
  input: Pick<SceneInput, 'profile' | 'origin' | 'mappedTown'> & {
    readonly worldCorridor: WorldCorridor;
  },
): Pick<SceneInput, 'profile' | 'origin'> & {
  readonly seed: number;
  readonly setting: TrafficSettingAt;
  readonly town: TownAt;
  readonly lineAt: (along: number) => number;
} {
  const { profile, origin } = input;
  const seed = scatterSeed(profile);
  const { setting, town } = trafficOf(input, input.worldCorridor, seed);
  const line = drawnLine(profile);
  return {
    profile,
    origin,
    seed,
    setting,
    town,
    lineAt: (along) => lineOffsetAt(line, along),
  };
}

/** How far apart a car's axles are taken to be when its pitch is read off the road, metres: **2.6**. */
const MOVING_PITCH_SPAN_METRES = 2.6;

/**
 * The moving cars a frame draws — #3283 (`moving-cars.ts`): each kept
 * oncoming car in reach of the rider's DRAWN place and on the corridor this
 * frame built, stood in the other half of the road and facing against it,
 * and each kept crossing car on its cross street, stood on the drawn ground;
 * the `moving-cars.ts` §`MOVING_CARS_MAX` nearest. Only after the riders are
 * placed, and read from the rider's own line (`riders`, {@link placedRiders}'
 * on the same corridor): a car never moves the rider.
 *
 * #4363: with others on the road — the pacer, a group — each crossing car is
 * placed by whoever of `riders` leads, and {@link outOfTheWay} hides what is
 * in a drawn rider's or a cyclist's (`cyclists`, {@link placedCyclists}' on
 * the same corridor) way. What a ride remembers from frame to frame — what it
 * hid, and what placed each crossing under way ({@link crossingCarsHeld}) —
 * is in the {@link SceneInput.movingCarMemory} its caller hands in.
 *
 * #4554: in a Delivery round, the round's own oncoming cars
 * ({@link SceneInput.roundTraffic}) and nothing else, placed the same way.
 *
 * Its own export for {@link placedCyclists}' reason: a test sweeping
 * thousands of rider positions places them without building the scenery.
 * `moving-cars-scene.test.ts` checks that it and `sceneFrame` agree.
 */
export function placedMovingCars(
  input: SceneInput,
  corridor: RoadCorridor,
  riders: readonly PlacedRider[],
  /** #4349: this frame's ground, which a crossing car's street is laid on. */
  drawn: TerrainMesh,
  cyclists: readonly SceneryCyclist[] = [],
): readonly MovingCar[] {
  if (!movingCarsAllowed(input)) return [];
  const { centre } = riddenRoad(corridor);
  const first = centre[0];
  const last = centre[centre.length - 1];
  if (first === undefined || last === undefined || riders[0] === undefined) return [];
  const { profile, origin } = input;
  const rider = drawnRider(input).distance;
  const seed = scatterSeed(profile);
  const { setting, town } = trafficOf(input, input.worldCorridor, seed);
  // The rider's own line, which is where they are drawn.
  const line = input.centreline === true ? undefined : (easingLine(input) ?? racingLine(profile));
  const lateralAt = (at: number): number => (line === undefined ? 0 : lineOffsetAt(line, at));
  const speed = input.state.ride.speed as number;
  // #4363: whether anybody else is on the road: a group, whose rider is
  // steered and drawn with its bots, or the pacer.
  const steered = input.raceBots !== undefined || input.steeredLateral !== undefined;
  const shared = riders.length > 1 || steered;
  const placed: PlacedMovingCar[] = [];
  const round = input.roundTraffic;
  for (const each of round ??
    oncomingCarsInReach(profile, origin, seed, setting, town, lateralAt, rider)) {
    if (each.along < first.along || each.along > last.along) continue;
    const at = (along: number): RiderMarker =>
      markerAt(
        corridor,
        along,
        'bot',
        { metres: -ROAD_SIDE * MOVING_CAR_LANE_METRES, rate: 0 },
        { bicycle: 0, body: 0 },
        undefined,
        { pedalling: 0, rideSeconds: 0 },
      );
    const middle = at(each.along);
    // Its nose is back along the route, the way it drives.
    const nose = at(each.along - MOVING_PITCH_SPAN_METRES / 2);
    const tail = at(each.along + MOVING_PITCH_SPAN_METRES / 2);
    placed.push({
      distance: Math.abs(each.along - rider),
      id: `o${String(each.car.meeting)}`,
      oncoming: each.car,
      car: {
        kind: 'oncoming',
        x: middle.x,
        y: middle.y,
        z: middle.z,
        heading: Math.atan2(-middle.headingX, -middle.headingZ),
        pitch: Math.atan2(nose.y - tail.y, MOVING_PITCH_SPAN_METRES),
        look: each.car.key,
        travelled: each.travelled,
        speed: each.car.pace * speed,
        curvature: each.curvature,
      },
    });
  }
  // #4554: a round's cars were ruled on whole when it began, so none is hidden here.
  if (round !== undefined) {
    placed.sort((a, b) => a.distance - b.distance);
    return placed.slice(0, MOVING_CARS_MAX).map((each) => each.car);
  }
  const junctions = mappedJunctions(
    input.worldCorridor,
    profile,
    origin,
    seed,
    input.landClass ?? NO_LAND_CLASS,
  );
  // #4363: placed by whoever leads, wherever another rides with the rider —
  // a group's bots by their own distances, so one up the road past the
  // corridor's end, which is not drawn, still leads, and the lead never steps back.
  const lead = shared
    ? Math.max(
        ...riders.map((each) => each.along),
        ...(input.raceBots ?? []).map((bot) => bot.distanceMetres),
      )
    : undefined;
  // #4363: what this ride remembers, where its caller holds it a memory.
  const held =
    input.movingCarMemory === undefined ? undefined : heldFor(input.movingCarMemory, profile);
  const crossing = crossingCarsHeld(
    (at, front, kept) =>
      crossingCarsInReach({ profile, origin }, seed, setting, town, junctions, at, front, kept),
    rider,
    lead,
    held,
  );
  if (crossing.length > 0) {
    // #4349: on its street as it is drawn, on this frame's ground.
    const ground = drawnStreetGround(
      routeGround(profile, origin, seed, input.landClass ?? NO_LAND_CLASS),
      drawn,
    );
    const half = MOVING_PITCH_SPAN_METRES / 2;
    for (const each of crossing) {
      const about = ground.about(each.x, each.z);
      const noseX = each.x + each.ux * half;
      const noseZ = each.z + each.uz * half;
      const tailX = each.x - each.ux * half;
      const tailZ = each.z - each.uz * half;
      // None over water or off the drawn ground, at its middle or either end.
      if (about === undefined) continue;
      if (ground.about(noseX, noseZ) === undefined || ground.about(tailX, tailZ) === undefined) {
        continue;
      }
      const noseY = about(noseX, noseZ);
      const tailY = about(tailX, tailZ);
      placed.push({
        distance: each.distance,
        id: `x${String(each.junction)}`,
        car: {
          kind: 'crossing',
          x: each.x,
          y: (noseY + tailY) / 2,
          z: each.z,
          heading: Math.atan2(each.ux, each.uz),
          pitch: Math.atan2(noseY - tailY, MOVING_PITCH_SPAN_METRES),
          look: each.car.key,
          travelled: each.travelled,
          speed: each.car.pace * speed,
          curvature: each.curvature,
        },
      });
    }
  }
  placed.sort((a, b) => a.distance - b.distance);
  // #4363: the ride's hidden cars, each forgotten once it is out of reach and
  // never before: a frame with nobody else on the road brings none back.
  const hidden = held?.hidden ?? new Set<string>();
  const inReach = new Set([...placed.map((each) => each.id), ...crossing.map(crossingId)]);
  for (const id of hidden) if (!inReach.has(id)) hidden.delete(id);
  // #4374: an oncoming car is ruled on once more, as it comes into view: where
  // a member of the group may pull off into its lane before it has passed, it
  // is held back from the start. Already in view, it has only the rule below.
  if (held !== undefined) {
    const { met } = held;
    // One the rider has met and that has gone out of reach never comes back.
    for (const [id, meeting] of met) if (meeting < rider && !inReach.has(id)) met.delete(id);
    for (const { id, oncoming } of placed) {
      if (oncoming === undefined || met.has(id)) continue;
      met.set(id, oncoming.meeting);
      if (input.pullOffWithin?.(secondsToPassOncoming(oncoming, rider, speed)) === true) {
        hidden.add(id);
      }
    }
  }
  if (shared) {
    outOfTheWay(
      hidden,
      placed,
      riders,
      cyclists,
      rider,
      steered,
      line === undefined ? undefined : lateralAt,
    );
  }
  const shown = hidden.size === 0 ? placed : placed.filter((each) => !hidden.has(each.id));
  return shown.slice(0, MOVING_CARS_MAX).map((each) => each.car);
}

/** A crossing car's name in a {@link MovingCarMemory}: its junction, on its lap. */
function crossingId(car: CrossingInReach): string {
  return `x${String(car.junction)}`;
}

/**
 * How far past a junction the rider is when nothing places its crossing car
 * any more, metres: `moving-cars.ts` §`crossingCarsInReach`'s reach, which is
 * measured from the lead, never behind the rider.
 */
export const CROSSING_GONE_METRES =
  MOVING_CAR_DRAW_METRES + JUNCTION_CLEAR_METRES + CROSSING_REACH_METRES / CROSSING_CAR_PACE[0];

/**
 * How much faster than its own pace a crossing car placed behind the lead
 * drives until it is placed by the lead, as a share of that pace: **1**, so
 * at most twice its pace, `moving-cars.ts` §`CROSSING_CAR_PACE`'s 0.7 of the
 * rider's speed doubled — still a car's speed beside a bicycle's.
 */
const CROSSING_CATCH_UP = 1;

/**
 * The crossing cars on their paths this frame — #4363: each placed by `place`
 * at the rider's distance `rider`, by the distance `front` (where its car is,
 * `moving-cars.ts` §`crossingCarAt`) and kept for the riders as `shared`
 * says (§`crossingCarKept`). The frame's own is the `lead`'s, or with nobody
 * else on the road the rider's; a ride's `held` memory changes that for a
 * car it holds:
 *
 * - **A car on its path last frame keeps its `shared`, and its `front` never
 *   jumps.** It moves on with the rider, and toward the lead at most
 *   {@link CROSSING_CATCH_UP} faster: where a ride gains a lead (the pacer, a
 *   group), a crossing under way speeds up to clear for it rather than jump
 *   along its path; where a ride loses one, it carries on as far ahead of the
 *   rider as it was. Placed by the lead, as every car of a ride that had one
 *   all along is, it stays placed by the lead. One caught short of the lead
 *   has {@link outOfTheWay}'s last resort, as every car has.
 * - **A car that has left its path is not placed again** until the rider is
 *   {@link CROSSING_GONE_METRES} past its junction, when nothing would: by
 *   the rider's distance, behind a lead's, it may be on its path still.
 * - **A car is not brought into view part way along its path.** At a frame
 *   that gained or lost a lead, one already on its path at the frame before
 *   by the frame's own placing, and not by the old, is held as gone too.
 *
 * With no `held`, the frame's own placing, as a frame with nothing to
 * remember has always had.
 */
function crossingCarsHeld(
  place: (rider: number, front: number, shared: boolean) => readonly CrossingInReach[],
  rider: number,
  lead: number | undefined,
  held: HeldMovingCars | undefined,
): readonly CrossingInReach[] {
  const shared = lead !== undefined;
  const front = lead ?? rider;
  const byFrame = place(rider, front, shared);
  if (held === undefined) return byFrame;
  const { gone, last } = held;
  for (const [id, junction] of gone) if (rider - junction > CROSSING_GONE_METRES) gone.delete(id);
  const placings = new Map<string, readonly CrossingInReach[]>([
    [`${String(front)} ${String(shared)}`, byFrame],
  ]);
  const placedBy = (by: number, kept: boolean): readonly CrossingInReach[] => {
    const key = `${String(by)} ${String(kept)}`;
    let found = placings.get(key);
    if (found === undefined) {
      found = place(rider, by, kept);
      placings.set(key, found);
    }
    return found;
  };
  const switched = last !== undefined && last.shared !== shared;
  // How far the rider moved, and the lead, since the frame before: a lead
  // gained or lost moves nobody.
  const rode = last === undefined ? 0 : Math.max(0, rider - last.rider);
  const led = last === undefined || switched ? 0 : Math.max(0, front - last.front);
  const toward = (1 + CROSSING_CATCH_UP) * Math.max(rode, led);
  const out: CrossingInReach[] = [];
  const onPath = new Map<string, HeldCrossing>();
  for (const [id, was] of held.crossing) {
    const by = Math.max(was.front + rode, Math.min(front, was.front + toward));
    const car = placedBy(by, was.shared).find((each) => crossingId(each) === id);
    if (car === undefined) {
      gone.set(id, was.junction);
      continue;
    }
    out.push(car);
    onPath.set(id, { front: by, shared: was.shared, junction: car.junction });
  }
  const before =
    last === undefined || !switched ? [] : place(last.rider, last.rider + front - rider, shared);
  for (const car of byFrame) {
    const id = crossingId(car);
    if (onPath.has(id) || gone.has(id)) continue;
    if (before.some((each) => crossingId(each) === id)) {
      gone.set(id, car.junction);
      continue;
    }
    out.push(car);
    onPath.set(id, { front, shared, junction: car.junction });
  }
  held.crossing = onPath;
  held.last = { rider, front, shared };
  out.sort((a, b) => a.distance - b.distance);
  return out;
}

/**
 * The mapped overpasses and underpasses in view — #2661 (`overpasses.ts`):
 * whole crossings, in the room the streams' `streamParts` bridges leave of
 * the one belt's {@link MAXIMUM_BRIDGE_PARTS}, and since #2699 each
 * overpass's road. None with no map data.
 */
function crossingsInView(
  input: SceneInput,
  corridor: RoadCorridor,
  seed: number,
  riderDistance: number,
  streamParts: number,
): CrossingsInView {
  if (input.worldCorridor === undefined) return NO_CROSSINGS_IN_VIEW;
  return gradeCrossingsAt(
    input.profile,
    input.origin,
    seed,
    (corridor.centre[0] as CorridorPoint).along,
    (corridor.centre[corridor.centre.length - 1] as CorridorPoint).along,
    riderDistance,
    mappedGradeCrossings(input.worldCorridor, input.profile, input.origin),
    input.landClass ?? NO_LAND_CLASS,
    MAXIMUM_BRIDGE_PARTS - streamParts,
  );
}

/** The walls a frame's ridden road carries, laid round what joins it. @see openAtMouths */
interface WallsLaid {
  /** The streams' bridges and the mapped spans' parapets: the belt's first boxes. */
  readonly bridges: readonly BridgePart[];
  readonly crossings: CrossingsInView;
  /** What a guard rail ends at (`roadside-safety.ts`). */
  readonly walls: readonly ParapetSpan[];
}

/**
 * #4821: the frame's bridge walls with none across the mouth of anything that
 * joins the road on the bridge (`parapet-mouths.ts` §`wallGaps`): the boxes as
 * they were laid where nothing does, which is nearly every frame, and
 * otherwise the streams' decks, the mapped spans and the underpasses laid
 * again over what is left. The same instanced box in the same call, at most
 * {@link MAXIMUM_BRIDGE_PARTS} of them.
 */
function openAtMouths(
  input: SceneInput,
  corridor: RoadCorridor,
  ways: Waterways,
  mappedSpans: readonly RiddenSpan[],
  laid: {
    readonly streamBridges: readonly BridgePart[];
    readonly crossings: CrossingsInView;
  },
  riderDistance: number,
  seed: number,
  joining: readonly SideRoad[],
  railway: readonly SideRoad[],
): WallsLaid {
  const { profile, origin } = input;
  const walls = withSpanParapets(bridgeSpans(profile, corridor, ways), mappedSpans);
  const whole = { bridges: laid.streamBridges, crossings: laid.crossings, walls };
  const first = (corridor.centre[0] as CorridorPoint).along;
  const last = (corridor.centre[corridor.centre.length - 1] as CorridorPoint).along;
  const all = [...walls, ...underpassWalls(laid.crossings, profile, origin)];
  if (!all.some((wall) => wall.to > first && wall.from < last)) return whole;
  const gaps = wallGaps(
    all,
    { from: first, to: last },
    {
      profile,
      origin,
      sideRoads: joining,
      ...(input.worldCorridor === undefined || railway.length === 0
        ? {}
        : {
            railway: {
              track: railway,
              crossings: levelCrossings(
                input.worldCorridor,
                profile,
                origin,
                seed,
                input.landClass ?? NO_LAND_CLASS,
              ).map((crossing) => crossing.along),
            },
          }),
      corridor: input.footwaysOff === true ? undefined : input.worldCorridor,
      buildings: input.mappedBuildings,
    },
  );
  if (gaps === NO_WALL_GAPS) return whole;
  const water = bridgeParts(profile, origin, corridor, ways, gaps);
  const crossed = crossingPartsOutside(laid.crossings, profile, origin, gaps);
  const spans = riddenSpanParts(
    profile,
    origin,
    corridor,
    mappedSpans,
    ways,
    riderDistance,
    MAXIMUM_BRIDGE_PARTS - water.length - crossed.length,
    gaps,
  );
  return {
    bridges: [...water, ...spans],
    crossings: {
      ...laid.crossings,
      // A wall cut in two is a box more: the crossings' last give way, never the belt's bound.
      parts: crossed.slice(0, MAXIMUM_BRIDGE_PARTS - water.length - spans.length),
    },
    walls: wallsOutside(walls, gaps),
  };
}

/**
 * The streams, lakes and bridges in view — the streams' (#459) and, since
 * #2661, the mapped overpasses' and underpasses' boxes, the streams' first.
 * @see SceneFrame.water
 */
function water(
  input: SceneInput,
  corridor: RoadCorridor,
  ways: Waterways,
  streams: readonly BridgePart[],
  crossings: CrossingsInView,
  nearby: readonly SideRoad[],
  ground: TerrainMesh,
  camera: CameraPose,
  seed: number,
): WaterFrame {
  const pools =
    input.worldCorridor === undefined
      ? []
      : poolsInView(
          input.worldCorridor,
          input.profile,
          input.origin,
          seed,
          input.landClass ?? NO_LAND_CLASS,
          camera.x,
          camera.z,
          // #4357: on the ground this frame draws, not the nearest stretch's.
          ground,
        );
  const bridges = crossings.parts.length === 0 ? streams : [...streams, ...crossings.parts];
  // #3105: and the parapets of the side streets' decks in view, in what room
  // the belt has left. None but on an open-world ride (`nearby-streets.ts`).
  const decks = sideDeckParts(nearby, MAXIMUM_BRIDGE_PARTS - bridges.length);
  const decked = decks.length === 0 ? bridges : [...bridges, ...decks];
  // #4452: and a long deck's piers, LAST: under the ridden deck, they are
  // what a rider sees least of. A pier takes only the boxes the decks, their
  // ends, the mapped spans' parapets, the roads crossing over and under and
  // the side streets' decks have left.
  const piers = bridgePiers(
    input.profile,
    input.origin,
    corridor,
    ways,
    MAXIMUM_BRIDGE_PARTS - decked.length,
  );
  return {
    surface: waterSurface(input.profile, input.origin, corridor, ways, ground, pools),
    bridges: piers.length === 0 ? decked : [...decked, ...piers],
    seconds: input.state.elapsed,
  };
}

/**
 * What every frame's scenery asks of the side roads in view, remembered —
 * #2439. Not a cache keyed on a route: its answers are keyed on the side
 * roads themselves, and each frame drops those of every road it no longer
 * sees, so a new route's first frame finds none to reuse.
 */
const SCENERY_CLEARANCE = sideRoadClearance(onSideRoad);

/**
 * What of a composed route's planting stands clear of the map, kept from frame
 * to frame — #4645. The planter hands the same array until the rider has gone
 * `composed/composed-scenery.ts` §`COMPOSED_STEP_METRES`, and an array is of
 * one route, ground and set of mapped buildings; so beside it only the side
 * roads and the streets in view can change the answer, and those are compared
 * one by one: a frame makes its lists anew and keeps what is in them. Asked
 * again on every frame it was some 500 plants against some 100 side roads.
 */
const COMPOSED_CLEAR = keptClear();

function keptClear(): (
  plants: readonly ScatterItem[],
  roads: readonly SideRoad[],
  walked: WalkedGround | undefined,
  clear: () => readonly ScatterItem[],
) => readonly ScatterItem[] {
  let held:
    | {
        readonly plants: readonly ScatterItem[];
        readonly roads: readonly SideRoad[];
        readonly streets: readonly VillageStreet[] | undefined;
        readonly clear: readonly ScatterItem[];
      }
    | undefined;
  const same = <T>(first: readonly T[] | undefined, second: readonly T[] | undefined): boolean =>
    first?.length === second?.length && (first ?? []).every((each, at) => each === second?.[at]);
  return (plants, roads, walked, clear) => {
    if (
      held?.plants !== plants ||
      !same(held.roads, roads) ||
      !same(held.streets, walked?.streets)
    ) {
      held = { plants, roads: [...roads], streets: walked && [...walked.streets], clear: clear() };
    }
    return held.clear;
  };
}

/** No course dressing: a frame on a rung that draws no structure, or with the lever off. */
const NO_DRESSING: readonly DressingPiece[] = [];

/**
 * How far off a side road's edge a tree, shrub or rock stands, in metres —
 * #2428: its whole drawn reach at its scale, the larger of the two worlds'
 * (`near-field.ts` §`sceneryReach`: one arrangement draws both, ADR 0026
 * D-3), with the realistic foliage's sway ({@link FOLIAGE_SWAY_METRES}), and
 * never less than `cross-streets.ts` §`SIDE_ROAD_SCENERY_MARGIN_METRES`.
 *
 * Measured as a point 1.5 m clear, a fir at the top of its scale reaches
 * 5.1 m, 3.6 m across the side road: more than a driveway's whole 3.5 m.
 * That is the likeliest of what the owner saw drawn across crossings and
 * driveways (2026-11-09); a shrub's reach is 1.54 m at its largest, so it
 * keeps the 1.5 m and a little more.
 */
export function sideRoadNaturalMargin(item: ScatterItem): number {
  // A radius, not the box's half-width: foliage at a diagonal of the box
  // stands up to √2 times that from the trunk (as `near-field.ts` §`intrudes`
  // reasons). A rock does not sway.
  const reach = Math.max(
    sceneryPlanRadius(item.kind, 'realistic'),
    sceneryPlanRadius(item.kind, 'stylised'),
  );
  const sway = item.kind === 'rock' ? 0 : FOLIAGE_SWAY_METRES;
  // #3252's review: by the size it is DRAWN at, as the renderer sizes it.
  const drawn = drawnScale(item);
  const across = reach * drawn.across;
  // #4669: and as far as its lean carries its top (`scenery-plan.ts`
  // §`instanceLean`): a tree in open country, by the realistic world's height.
  const lean = leanShift(item, sceneryReach(item.kind, 'realistic').top * drawn.up);
  return Math.max(SIDE_ROAD_SCENERY_MARGIN_METRES, across + sway + lean);
}

/**
 * Of generated scenery, what a built-in route's own file leaves standing —
 * #4645: everything where the ride has none, and nothing beside a stretch the
 * file covers (`composed/composition-file.ts` §`Composition.covers`).
 */
function generatedOnly(
  { composition, profile, origin }: SceneInput,
  items: readonly ScatterItem[],
): readonly ScatterItem[] {
  if (composition === undefined || items.length === 0) return items;
  if (coversAll(composition, profile)) return [];
  return items.filter(({ x, z }) => {
    const near = nearestOnDrawnRoad(profile, origin, x, z, COMPOSED_COVER_METRES);
    return near === undefined || !coveredBy(composition, profile, near.along);
  });
}

/**
 * `structures` with no field boundary beside a stretch a built-in route's own
 * file covers — #4876. A made-up hedge, fence or field wall divides fields, and
 * what the file covers is a park: its own hedges are in it.
 */
function boundariesUncomposed(
  input: SceneInput,
  structures: readonly ScatterItem[],
): readonly ScatterItem[] {
  if (input.composition === undefined) return structures;
  const boundary = ({ kind }: ScatterItem): boolean => BOUNDARY_KINDS.has(kind as StructureKind);
  const left = new Set(generatedOnly(input, structures.filter(boundary)));
  return structures.filter((item) => !boundary(item) || left.has(item));
}

/**
 * The scenery for exactly the stretch of road this frame drew.
 *
 * ⚠️ **The span comes from the corridor rather than from `VIEW_AHEAD_METRES` and
 * `VIEW_BEHIND_METRES`.** Reading the two constants here would be a second
 * statement of how far the rider can see, and the day either moves — or the day
 * a caller passes `roadCorridor` an override, which its options already allow —
 * the scenery would stop where the road no longer does. Taking the first and
 * last centreline point's own `along` cannot drift, because it *is* what was
 * built.
 */
function scenery(
  corridor: RoadCorridor,
  input: SceneInput,
  riderDistance: number,
  seed: number,
  sideRoads: readonly SideRoad[],
  /** #3095: the ways out this frame reaches. @see waysReached */
  reached: readonly ReachedWay[],
  /**
   * #4631: what a person walks, rides or drives on (`walked-ground.ts`), which
   * every tree, shrub and rock below is kept off before anything else is
   * asked of it; `undefined` is the control, {@link SceneInput.walkedGroundOff}.
   */
  walked: WalkedGround | undefined,
  /**
   * #3319: the street trees of the streets in view (`street-trees.ts`), and
   * since the owner's ruling of 2026-12-02 a mapped town's verge and garden
   * trees (`town-trees.ts`).
   */
  streetTrees: readonly ScatterItem[],
  /**
   * #3319: the side roads those trees keep off — every one but the ways out.
   * A way out is the road a village's street along it stands beside, so its
   * trees would be cleared off their own road and come back on the press
   * that makes it the route's. Its mouth is the street's own: its runs break
   * there (`streets.ts`), and a tree stands a spacing in from a run's end.
   */
  streetTreeRoads: readonly SideRoad[],
  /** PR #3578: a mapped town's verge and garden trees (`town-trees.ts`). */
  townTrees: readonly ScatterItem[],
  /** #4833: the street trees that are in their budget already. @see streetTreesAhead */
  plantedAhead: PlantedRoad | undefined,
  /** #4645: a built-in route's own planting in view (`composed/composed-scenery.ts`). */
  composedPlants: readonly ScatterItem[] | undefined,
  /** The ground this frame draws, which that planting is stood on once it is cleared. */
  ground: TerrainMesh,
): {
  readonly scatter: readonly ScatterItem[];
  readonly billboards: readonly Billboard[];
  /** #4810: the plots along the ways out that stand empty on the road being ridden. */
  readonly emptied: readonly ScatterItem[];
  /**
   * #4642: whether a small thing `radius` wide about `(x, z)` stands clear of
   * every building, drive, side road, village and billboard this frame's
   * trees are kept off, asked of the same functions in the same order.
   */
  readonly clearOfBuilt: (x: number, z: number, radius: number) => boolean;
  /**
   * #4642: the nearest point to `(x, z)`, within `reach`, at the foot of a
   * wall, a hedge, a fence, a signpost or a roadside post this frame carries:
   * where a mower does not reach and the grass grows rough.
   * @see CoverGround.boundary
   */
  readonly boundaryNear: (x: number, z: number, reach: number) => CoverBoundaryFoot | undefined;
} {
  const first = corridor.centre[0] as CorridorPoint;
  const last = corridor.centre[corridor.centre.length - 1] as CorridorPoint;
  // #1546: what the ground is where map data was read; nothing, where it was not.
  const land = input.landClass ?? NO_LAND_CLASS;
  // #1542: what the countryside makes of it, lever by lever.
  const countryside = countrysideWithout(input.countrysideOff ?? []);
  // #966. The billboards come out of the structures' budget FIRST: a rung that
  // takes structures away takes them too, and none is ever extra.
  const structureBudget = Math.max(0, input.structureItems ?? STRUCTURE_MAX_ITEMS);
  // #1565: and none on a side road.
  // #3095: and those along every way out, the nearest of all of them kept.
  const billboards = boardsClearOfSideRoads(
    nearestBillboards(
      withBillboardsOnWays(
        billboardsAt(input.profile, input.origin, seed, first.along, last.along, land),
        reached,
        input,
        seed,
        land,
      ),
      riderDistance,
      structureBudget,
    ),
    sideRoads,
    BILLBOARD_FOOTPRINT,
    SCENERY_CLEARANCE,
  );
  // #460. The villages, farmsteads and field boundaries, FIRST — so that a belt
  // spending its budget in frame order never loses a house to a far tree — and
  // the natural scenery kept clear of every building, and of every billboard.
  // #1534: and off every settlement's ground, so no house stands in a wood.
  const footprints: SettlementFootprint[] = [];
  const placed = structuresAt(
    input.profile,
    input.origin,
    seed,
    first.along,
    last.along,
    { maxItems: structureBudget - billboards.length, riderMetres: riderDistance },
    footprints,
    land,
    // #1550: the corridor's kept footprints and commercial land, built once a
    // corridor, which the procedural lots of a mapped town keep clear of.
    // `null` is the `-lots` control: no lots at all.
    input.lotsOff === true ? null : (input.mappedTown ?? NO_MAPPED_TOWN),
    countryside,
  );
  // #3051: and those along every way out the route does not take, under the
  // one budget: the road's and the ways' together, so what a frame carries
  // does not turn on which of them the route takes.
  const emptied: ScatterItem[] = [];
  const structures = boundariesUncomposed(
    input,
    withStructuresOnWays(
      placed,
      input,
      seed,
      placeOnCorridor(corridor, riderDistance),
      last.along,
      structureBudget - billboards.length,
      footprints,
      emptied,
      land,
      countryside,
    ),
  );
  // #1565: no wall, hedge, fence, signpost or building on a side road, and no
  // tree, shrub or rock either.
  // #2428: and none across a mapped building's driveway, a roadside hedge
  // row the likeliest. #3132: and no building on a mapped building's plot.
  const built = clearOfDriveways(
    clearOfSideRoads(structures, sideRoads, SCENERY_CLEARANCE, sideRoadNaturalMargin),
    input.mappedBuildings,
  );
  // #4810: nothing grows where a plot was left empty either, so no tree comes
  // up at a junction choice beside a plot the road then taken empties.
  const plots = emptied.length === 0 ? built : [...built, ...emptied];
  // #3319: the street trees, on built-up land by design, so never through
  // #1534's rule — but off every side road's mouth, mapped building and
  // driveway by their drawn reach, as the natural scenery is, and off every
  // structure and billboard. Out of the natural scenery's budget, the nearest
  // first and after they are cleared (so no slot goes to a tree then taken
  // away), so a rung that thins the scenery thins them too and the frame
  // carries no more than it. And ahead of the natural scenery in the list
  // below: a frame built here is under the belts' budget, but a belt handed a
  // frame built at the rung before last spends its budget in frame order and
  // stops where it runs out (`three-renderer.ts` §`ScatterBelt.setBudget`,
  // §`RealisticVegetationBelt.setBudget`), and keeps the street trees then.
  const scatterBudget = scatterBudgetOf(input);
  // #4631: the ONE check that keeps a tree, a shrub and a rock off the road,
  // the mapped footways and the pavements — asked of every source below,
  // FIRST: a planted tree it moves off a footway is then cleared off the
  // buildings, driveways and side roads where it now stands, and no slot of
  // the budget goes to one it leaves out.
  const offWalked = (items: readonly ScatterItem[]): readonly ScatterItem[] =>
    walked === undefined || items.length === 0 ? items : clearOfWalkedGround(items, walked);
  const offMapped = (
    trees: readonly ScatterItem[],
    roads: readonly SideRoad[],
  ): readonly ScatterItem[] =>
    clearOfSideRoads(
      clearOfMappedBuildings(offWalked(trees), input.mappedBuildings, sideRoadNaturalMargin),
      roads,
      SCENERY_CLEARANCE,
      sideRoadNaturalMargin,
    );
  const offBuilt = (trees: readonly ScatterItem[]): readonly ScatterItem[] =>
    clearOfBillboards(clearOfBuildings(trees, plots), billboards);
  const plantedClear = (
    trees: readonly ScatterItem[],
    roads: readonly SideRoad[],
  ): readonly ScatterItem[] => (trees.length === 0 ? trees : offBuilt(offMapped(trees, roads)));
  // The owner's ruling of 2026-12-02 on PR #3578: a mapped town's trees are
  // cleared off every side road the frame draws, the ways out among them —
  // they stand along the route's road and know nothing of a way's mouth.
  // #4385: and the gardens round a mapped town's procedural lots, which no
  // mapped house's garden reaches, planted and cleared as its trees are.
  const lotGardens = lotGardensOf(built, input.profile, input.origin, seed, land);
  const town = plantedClear(
    lotGardens.length === 0 ? townTrees : [...townTrees, ...lotGardens],
    sideRoads,
  );
  const street = plantedClear(streetTrees, streetTreeRoads);
  // #4385: of the gardens' shrubs, only those the renderer can draw as meshes
  // are carried, so the rest of their slots go to trees and natural scenery.
  const riderPlace = placeOnCorridor(corridor, riderDistance);
  // The road's direction at the rider; none on a corridor of one point, where nothing is behind.
  const ridden = riddenRoad(corridor).centre;
  const roadFrom = ridden[riderPlace.index] ?? riderPlace;
  const roadTo = ridden[riderPlace.index + 1] ?? roadFrom;
  const roadRun = Math.hypot(roadTo.x - roadFrom.x, roadTo.z - roadFrom.z) || 1;
  const townsOwn = gardenShrubsCarried(
    generatedOnly(
      input,
      town.length === 0 ? street : street.length === 0 ? town : [...street, ...town],
    ),
    riderPlace,
    (roadTo.x - roadFrom.x) / roadRun,
    (roadTo.z - roadFrom.z) / roadRun,
  );
  // #4645: a composed route's own, checked once for as long as nothing they are
  // checked against changes, and stood on this frame's ground where they are left.
  const composed =
    composedPlants === undefined
      ? []
      : offBuilt(
          standingOnGround(
            COMPOSED_CLEAR(composedPlants, sideRoads, walked, () =>
              offMapped(composedPlants, sideRoads),
            ),
            ground,
          ),
        );
  const candidates = composed.length === 0 ? townsOwn : [...townsOwn, ...composed];
  // #4645: and nothing generated where the route's own file plants alone.
  const naturalAt = (room?: number): readonly ScatterItem[] =>
    generatedOnly(
      input,
      scatterAt(
        input.profile,
        input.origin,
        seed,
        first.along,
        last.along,
        {
          maxItems: scatterBudget,
          riderMetres: riderDistance,
          wholeBehind: input.behindMetres !== undefined,
          offView: corridor.offView,
          planted: plantedAhead,
          room,
        },
        land,
        countryside,
        // #3051: and along every way out the route does not take, in the one budget.
        input.waysOut,
      ),
    );
  // PR #3578's review: the natural scenery keeps up to
  // `scatter.ts` §`NATURAL_SCATTER_SHARE` of the budget where it wants that much, so
  // a low rung at a town's edge does not give every slot to the town's trees
  // ahead and strip the countryside round the rider. What it does not want
  // the planted trees may take.
  // #4833: where the trees ahead are known the two have shared the budget
  // already, by the same rule and for every place still to come.
  const wanted = naturalAt();
  const reserve = Math.min(wanted.length, Math.floor(scatterBudget * NATURAL_SCATTER_SHARE));
  // #4974: a film shot that looks back keeps all of a composed route's, whose
  // own budget has cut what is ahead and lets go of nothing behind.
  const planted =
    candidates.length === 0 || plantedAhead !== undefined || input.behindMetres !== undefined
      ? candidates
      : nearestWithin(
          candidates,
          placeOnCorridor(corridor, riderDistance),
          scatterBudget - reserve,
        );
  const left = Math.max(0, scatterBudget - planted.length);
  const natural = wanted.length <= left ? wanted : naturalAt(left);
  // #1549: and off every mapped building's ground, by #1534's rule — whose
  // control (`settlementsWooded`) leaves both standing.
  // #4631: off the walked ground first, as the planted trees are.
  const grown = offWalked(natural);
  const cleared = clearOfSideRoads(
    input.settlementsWooded === true
      ? grown
      : clearOfMappedBuildings(
          clearOfSettlements(grown, footprints, land),
          input.mappedBuildings,
          // #2428: off a driveway by its drawn reach, as off a side road.
          sideRoadNaturalMargin,
        ),
    sideRoads,
    SCENERY_CLEARANCE,
    sideRoadNaturalMargin,
  );
  const standing = clearOfBillboards(clearOfBuildings(cleared, plots), billboards);
  let feet: readonly BoundaryFoot[] | undefined;
  return {
    scatter: [...built, ...planted, ...standing],
    emptied,
    billboards,
    boundaryNear: (x, z, reach) => {
      // Made on the first question of a frame that plans a length, and on no other.
      feet ??= boundaryFeet(built, standing);
      return nearestBoundaryFoot(feet, x, z, reach);
    },
    clearOfBuilt: (x, z, radius) => {
      // A stone of no size, so each check measures from the point and adds `radius`.
      const point: readonly ScatterItem[] = [
        { kind: 'rock', x, y: 0, z, rotation: 0, scale: 1, variant: 0 },
      ];
      const margin = (): number => radius;
      return (
        clearOfBillboards(
          clearOfBuildings(
            clearOfSideRoads(
              clearOfMappedBuildings(
                clearOfSettlements(point, footprints),
                input.mappedBuildings,
                margin,
              ),
              sideRoads,
              SCENERY_CLEARANCE,
              margin,
            ),
            plots,
          ),
          billboards,
        ).length === 1
      );
    },
  };
}

/**
 * One thing a mower goes round — #4642: a piece of wall, hedge or fence as
 * the line it stands along (`half` its length either side of its point, along
 * `(alongX, alongZ)`), or a post, which is a line of no length; and `thick`,
 * half its thickness.
 */
interface BoundaryFoot {
  readonly x: number;
  readonly z: number;
  readonly alongX: number;
  readonly alongZ: number;
  readonly half: number;
  readonly thick: number;
}

/** Half a roadside post's thickness, in metres: **0.08**. */
const POST_HALF_METRES = 0.08;

/**
 * The feet of everything in a frame the grass grows rough against — #4642:
 * every wall, hedge and fence of `built` (`settlements.ts` §`BOUNDARY_RUNS`
 * says how long a piece is, and §`STRUCTURE_FOOTPRINTS` how thick), every
 * signpost, and every roadside post of `standing`.
 */
function boundaryFeet(
  built: readonly ScatterItem[],
  standing: readonly ScatterItem[],
): readonly BoundaryFoot[] {
  const feet: BoundaryFoot[] = [];
  for (const item of built) {
    const half = BOUNDARY_RUNS.halfOf(item);
    if (half === undefined && item.kind !== 'signpost') continue;
    const turn = item.rotation ?? 0;
    feet.push({
      x: item.x,
      z: item.z,
      // Ahead is `(sin, cos)`, as three turns a yaw.
      alongX: Math.sin(turn),
      alongZ: Math.cos(turn),
      half: half ?? 0,
      thick: STRUCTURE_FOOTPRINTS[item.kind as StructureKind].x * item.scale,
    });
  }
  for (const item of standing) {
    if (item.kind !== 'post') continue;
    feet.push({ x: item.x, z: item.z, alongX: 0, alongZ: 1, half: 0, thick: POST_HALF_METRES });
  }
  return feet;
}

/**
 * The foot of `feet` whose FACE is nearest `(x, z)`, within `reach` of it, as
 * the nearest point of its middle line. By the face and not the middle line:
 * beside a thin fence and inside a thick hedge, a point is the hedge's.
 * @see CoverGround.boundary
 */
function nearestBoundaryFoot(
  feet: readonly BoundaryFoot[],
  x: number,
  z: number,
  reach: number,
): CoverBoundaryFoot | undefined {
  let nearest: CoverBoundaryFoot | undefined;
  let least = reach;
  for (const foot of feet) {
    const dx = x - foot.x;
    const dz = z - foot.z;
    const along = Math.min(foot.half, Math.max(-foot.half, dx * foot.alongX + dz * foot.alongZ));
    const px = foot.x + foot.alongX * along;
    const pz = foot.z + foot.alongZ * along;
    const fromFace = Math.hypot(x - px, z - pz) - foot.thick;
    if (!(fromFace < least)) continue;
    least = fromFace;
    nearest = { x: px, z: pz, acrossX: foot.alongZ, acrossZ: -foot.alongX, half: foot.thick };
  }
  return nearest;
}

/** How many trees, shrubs, rocks and posts this frame may carry. */
function scatterBudgetOf({ scatterItems }: SceneInput): number {
  return Math.max(0, scatterItems ?? SCATTER_MAX_ITEMS);
}

/** The one ride's street trees along its route. @see streetTreesAhead */
let villageTrees:
  | {
      readonly profile: RouteProfile;
      readonly origin: CorridorOrigin;
      readonly seed: number;
      readonly planted: PlantedRoad;
    }
  | undefined;

/**
 * The street trees of the villages made up along a ride's route, wherever on
 * it — #4833: what `scatter.ts` shares the scatter budget with ahead of the
 * rider, so that neither they nor the trees round them come and go.
 *
 * Only where a village's street is the one thing planted out of that budget
 * and the route says where they all are: a ride with no map data, no file of
 * its own and no junction to choose at. Elsewhere a frame shares the budget
 * by what stands in it, as every frame did.
 */
function streetTreesAhead(input: SceneInput, seed: number): PlantedRoad | undefined {
  const { profile, origin, composition } = input;
  if (
    composition !== undefined ||
    input.mappedTown !== undefined ||
    input.worldCorridor !== undefined ||
    (input.landClass ?? NO_LAND_CLASS) !== NO_LAND_CLASS ||
    sceneryAnchor(profile) !== undefined
  ) {
    return undefined;
  }
  if (
    villageTrees?.profile !== profile ||
    villageTrees.seed !== seed ||
    !sameOrigin(villageTrees.origin, origin)
  ) {
    const between = (fromMetres: number, toMetres: number): readonly number[] =>
      streetTreesAt(
        streetsAt(profile, origin, seed, fromMetres, toMetres),
        profile,
        origin,
        seed,
        NO_LAND_CLASS,
      )
        .map((tree): number => distanceOnRoute(profile, streetTreeAlong(tree) ?? Number.NaN))
        .filter((along) => along >= fromMetres && along < toMetres)
        .sort((a, b) => a - b);
    villageTrees = { profile, origin, seed, planted: { between } };
  }
  return villageTrees.planted;
}

/** Of a route's street trees in view, those its budget has room for. @see streetTreesAhead */
function inTheirBudget(
  trees: readonly ScatterItem[],
  planted: PlantedRoad | undefined,
  corridor: RoadCorridor,
  input: SceneInput,
  riderMetres: number,
  seed: number,
): readonly ScatterItem[] {
  if (planted === undefined || trees.length === 0) return trees;
  const drawn = plantedInBudget(
    input.profile,
    input.origin,
    seed,
    (corridor.centre[0] as CorridorPoint).along,
    (corridor.centre[corridor.centre.length - 1] as CorridorPoint).along,
    { maxItems: scatterBudgetOf(input), riderMetres, offView: corridor.offView, planted },
    NO_LAND_CLASS,
    countrysideWithout(input.countrysideOff ?? []),
  );
  return trees.filter((tree) => drawn(streetTreeAlong(tree) ?? Number.NaN));
}

/**
 * How many of the gardens' shrubs a frame carries: **16**, twice
 * `realistic-budget.ts` §`REALISTIC_NEAR_MESHES`' shrubs — #4385.
 *
 * The realistic world draws the nearest eight shrubs the camera can see as
 * meshes and no other at all (`three-renderer.ts`
 * §`RealisticVegetationBelt`). A street of lots plants about one shrub every
 * 6 m of road, so a full frame carried 71 of them, 63 never drawn, each in a
 * slot of the scatter budget: at the 60-item rung 32 slots went to shrubs
 * and 26 to trees, and at a town's edge they came out of the countryside's.
 * Twice the eight, because the camera's view is narrower than "not behind
 * the rider" ({@link GARDEN_SHRUB_BEHIND_METRES}).
 */
export const GARDEN_SHRUBS_CARRIED = 2 * REALISTIC_NEAR_MESHES.shrub;

/**
 * How far behind the rider, along the road there, a garden shrub is still
 * counted among the {@link GARDEN_SHRUBS_CARRIED}, metres: **15** — the
 * camera's `CAMERA_BEHIND_METRES` (4.5), the widest bush and room for a road
 * that bends under a camera that turns late. One further back is behind the
 * camera, and is carried only while there is room for it.
 */
export const GARDEN_SHRUB_BEHIND_METRES = 15;

/**
 * `planted` less every garden shrub beyond the {@link GARDEN_SHRUBS_CARRIED}
 * that come first — those not behind the rider
 * ({@link GARDEN_SHRUB_BEHIND_METRES}), the nearest first, and then those
 * behind — in its own order; `planted` itself where it has no more than
 * that. So of two shrubs ahead the nearer is never the one dropped, and one
 * is dropped or taken up far from the rider, or behind the camera.
 *
 * Only a shrub whose setting is `garden` is counted or dropped
 * (`town-trees.ts`, `lot-gardens.ts`): any other is kept, whatever is ever
 * planted beside them.
 *
 * ⚠️ **Allocates nothing once warm, and hands back ONE array, rewritten by
 * the next call**: a frame asks every time it is built, on any street of
 * gardens. Each shrub's rank is reckoned once into {@link CARRIED_RANKS} and
 * the sixteenth lowest is found by insertion into {@link CARRIED_LOWEST},
 * with no sort. `scenery` reads the result before it returns and keeps
 * nothing of it: what it keeps is copied by `nearestWithin` or by the
 * frame's own list.
 *
 * `rider` is where the rider is in plan and `headingX`, `headingZ` the road's
 * direction there, a unit vector, or nothing where it has none.
 *
 * Exported for `garden-shrubs-carried.test.ts`, which holds it on placed
 * shrubs; a frame reaches it through `scenery`, which `lot-gardens.test.ts`
 * reads.
 */
export function gardenShrubsCarried(
  planted: readonly ScatterItem[],
  rider: { readonly x: number; readonly z: number },
  headingX: number,
  headingZ: number,
): readonly ScatterItem[] {
  let shrubs = 0;
  for (const item of planted) if (isGardenShrub(item)) shrubs += 1;
  if (shrubs <= GARDEN_SHRUBS_CARRIED) return planted;
  if (CARRIED_RANKS.length < planted.length) CARRIED_RANKS = new Float64Array(planted.length * 2);
  const ranks = CARRIED_RANKS;
  const lowest = CARRIED_LOWEST;
  let held = 0;
  for (let index = 0; index < planted.length; index += 1) {
    const item = planted[index] as ScatterItem;
    if (!isGardenShrub(item)) continue;
    const dx = item.x - rider.x;
    const dz = item.z - rider.z;
    const behind = dx * headingX + dz * headingZ < -GARDEN_SHRUB_BEHIND_METRES;
    // A shrub behind the rider is ranked after every one that is not.
    const rank = Math.hypot(dx, dz) + (behind ? CARRIED_BEHIND : 0);
    ranks[index] = rank;
    // Into the lowest sixteen so far, in order.
    if (held === lowest.length && rank >= (lowest[held - 1] as number)) continue;
    let at = held < lowest.length ? held : held - 1;
    while (at > 0 && (lowest[at - 1] as number) > rank) {
      lowest[at] = lowest[at - 1] as number;
      at -= 1;
    }
    lowest[at] = rank;
    if (held < lowest.length) held += 1;
  }
  // Every shrub under the sixteenth rank, and of those level with it the first to make up the count.
  const last = lowest[held - 1] as number;
  let level = 0;
  for (let at = 0; at < held; at += 1) if (lowest[at] === last) level += 1;
  const carried = CARRIED;
  carried.length = 0;
  for (let index = 0; index < planted.length; index += 1) {
    const item = planted[index] as ScatterItem;
    if (isGardenShrub(item)) {
      const rank = ranks[index] as number;
      if (rank > last) continue;
      if (rank === last) {
        if (level === 0) continue;
        level -= 1;
      }
    }
    carried.push(item);
  }
  return carried;
}

/** Whether `item` is a garden's shrub: the one thing {@link gardenShrubsCarried} counts. */
function isGardenShrub(item: ScatterItem): boolean {
  return item.kind === 'shrub' && item.setting === 'garden';
}

/** What a shrub behind the rider is ranked after: further than any frame reaches. */
const CARRIED_BEHIND = 1e9;

/** {@link gardenShrubsCarried}'s scratch: each planted item's rank by its index, grown and never shrunk. */
let CARRIED_RANKS = new Float64Array(256);

/** {@link gardenShrubsCarried}'s scratch: the lowest ranks so far, in order. */
const CARRIED_LOWEST = new Float64Array(GARDEN_SHRUBS_CARRIED);

/** {@link gardenShrubsCarried}'s result, rewritten by each call. */
const CARRIED: ScatterItem[] = [];

/** A tree, a shrub, a rock or a post, and nothing built. */
function isScattered(item: ScatterItem): boolean {
  return (SCATTER_KINDS as readonly SceneryKind[]).includes(item.kind);
}

/**
 * Whether `item` is a street tree stood on a pavement's top, which the drawn
 * ground is under — #3319's review. @see standsOnPavement
 */
function onItsPavement(item: ScatterItem): boolean {
  return item.setting === 'street' && standsOnPavement(item);
}

/**
 * `items`, or the `most` of them nearest `rider` in plan where there are more
 * — #3319's street trees under the scatter budget. In their own order when
 * all are kept, so a frame under its budget is unchanged.
 */
function nearestWithin(
  items: readonly ScatterItem[],
  rider: { readonly x: number; readonly z: number },
  most: number,
): readonly ScatterItem[] {
  if (items.length <= most) return items;
  const away = (item: ScatterItem): number => Math.hypot(item.x - rider.x, item.z - rider.z);
  return [...items].sort((a, b) => away(a) - away(b)).slice(0, most);
}

/**
 * One way out of a junction that this frame's view reaches — #3095. @see waysReached
 */
interface ReachedWay {
  readonly way: ScatterWay;
  /** How far along the way's own view this frame's view reaches through its junction. */
  readonly toMetres: number;
  /** What a distance on the way's view is short of the same ride distance on the road's. */
  readonly shift: number;
}

const NO_REACHED: readonly ReachedWay[] = [];

/**
 * The ways out of an open-world ride's junctions that this frame's view
 * reaches (#3051, {@link SceneInput.waysOut}), each as far along it as the
 * view reaches through its junction, which is `toMetres` on the road — the
 * reach {@link withStructuresOnWays} reads the houses to. None on every
 * other ride.
 *
 * ⚠️ **What a way carries is what lies past its junction, and nothing short
 * of it.** Short of the junction a way's view is the road itself, which the
 * frame draws already. So a choice swaps which view carries what past the
 * junction, and the set the frame draws there is the same before and after.
 */
function waysReached(input: SceneInput, toMetres: number): readonly ReachedWay[] {
  const ways = input.waysOut;
  if (ways === undefined || ways.length === 0) return NO_REACHED;
  // Both views count ride distance from their own first sample.
  const rides = sceneryAnchor(input.profile)?.origin ?? 0;
  const reached: ReachedWay[] = [];
  for (const way of ways) {
    const shift = (sceneryAnchor(way.profile)?.origin ?? 0) - rides;
    const reach = toMetres - shift;
    if (reach > way.fromMetres) reached.push({ way, toMetres: reach, shift });
  }
  return reached;
}

const NO_JUNCTION_SURFACES: readonly JunctionSurface[] = [];

/**
 * The surfaces of the junctions of {@link SceneInput.junctionsTurned} — or,
 * on a course ride with map data, of those `course-junctions.ts` finds from
 * its corridor's streets (#4364) — that
 * are near a rider at `riderDistance` — #3133: from `way-roads.ts`
 * §`TURNED_OFF_REACH_METRES` behind them, as far as the road turned off is
 * drawn back (#3123), to the view's reach ahead.
 * ⚠️ Read off the constants, not the corridor: the corridor is built after,
 * since which of its stretches go unpainted is these surfaces' answer.
 */
function junctionSurfacesInView(
  input: SceneInput,
  riderDistance: number,
): readonly JunctionSurface[] {
  const fromMetres = riderDistance - TURNED_OFF_REACH_METRES;
  const toMetres = riderDistance + VIEW_AHEAD_METRES;
  const anchor = sceneryAnchor(input.profile);
  // #4364: a course ride's, found from its corridor's mapped streets.
  const junctions =
    input.junctionsTurned ??
    (input.worldCorridor === undefined || anchor !== undefined
      ? undefined
      : courseJunctionsTurned(
          input.worldCorridor,
          input.profile,
          input.origin,
          fromMetres,
          toMetres,
        ));
  if (junctions === undefined || junctions.length === 0) return NO_JUNCTION_SURFACES;
  return junctionSurfacesAt(
    input.profile,
    input.origin,
    junctions,
    // Both count ride distance from the view's first sample.
    anchor?.origin ?? 0,
    fromMetres,
    toMetres,
  );
}

/**
 * `reached`, with the road the rider turned off at each junction of
 * {@link SceneInput.turnedOff} they have passed — #3123: the way the route
 * would have taken, from the junction on, and the road itself from the
 * junction back, each to `way-roads.ts` §`TURNED_OFF_REACH_METRES`. A way
 * so handed is not handed again as a way out. `reached` itself where no
 * junction turned off at is behind the rider.
 */
function withTurnedOff(
  reached: readonly ReachedWay[],
  input: SceneInput,
  riderDistance: number,
): readonly WayReached[] {
  const turnedOff = input.turnedOff;
  if (turnedOff === undefined || turnedOff.length === 0) return reached;
  // Both views count ride distance from their own first sample.
  const rides = sceneryAnchor(input.profile)?.origin ?? 0;
  const passed = turnedOff.filter(({ junction }) => junction - rides <= riderDistance);
  if (passed.length === 0) return reached;
  const out: WayReached[] = reached.filter(
    ({ way }) => !passed.some((each) => each.way.profile === way.profile),
  );
  for (const { junction, way } of passed) {
    const junctionMetres = junction - rides;
    out.push(
      {
        way,
        toMetres: way.fromMetres + TURNED_OFF_REACH_METRES,
        shift: (sceneryAnchor(way.profile)?.origin ?? 0) - rides,
        turnedOff: { junctionMetres, back: false },
      },
      {
        way: { profile: input.profile, fromMetres: junctionMetres },
        toMetres: junctionMetres - TURNED_OFF_REACH_METRES,
        shift: 0,
        turnedOff: { junctionMetres, back: true },
      },
    );
  }
  return out;
}

/**
 * `road`'s side roads, with the crossroads of every village along each way
 * out `reached` past its junction — #3095: `cross-streets.ts`
 * §`sideRoadsAt` on the way's own view, with no mapped junction (the road's
 * mapped ones are the held streets', which the frame draws already).
 */
function withVillageCrossroadsOnWays(
  road: readonly SideRoad[],
  reached: readonly ReachedWay[],
  input: SceneInput,
  seed: number,
  riderDistance: number,
): readonly SideRoad[] {
  if (reached.length === 0) return road;
  const land = input.landClass ?? NO_LAND_CLASS;
  const onWays: SideRoad[] = [];
  for (const { way, toMetres, shift } of reached) {
    for (const each of sideRoadsAt(
      way.profile,
      input.origin,
      seed,
      way.fromMetres,
      toMetres,
      riderDistance - shift,
      [],
      land,
    )) {
      if (each.junction.along >= way.fromMetres && !onWays.includes(each)) onWays.push(each);
    }
  }
  return onWays.length === 0 ? road : [...road, ...onWays];
}

/**
 * Where the ride's junctions are on `profile`: each of
 * {@link SceneInput.junctionsSeen} that stands on its line, at its distance
 * there — #3095, the cuts `streets.ts` §`streetsAt` lays a village's street in
 * pieces at. The road's own junctions on the road, and on a way out its own
 * junction and those along it.
 *
 * ⚠️ **From the junctions the ride has seen, never from the ways out in
 * view.** The ways out change as a junction comes within the view's reach
 * ahead and drops out of it behind, and a cut made or dropped re-lays the
 * street it cuts: its pavements, lamp posts and walks, and the people on
 * them, moved on an ordinary frame with no press. The junctions seen are
 * seen 2 km ahead and kept 1 km behind (`open-world/road.ts`
 * §`junctionsSeen`), so the cuts on any street in view are the same on every
 * frame, and on every view through the junction.
 */
function junctionsOn(profile: RouteProfile, input: SceneInput): readonly number[] {
  const seen = input.junctionsSeen;
  if (seen === undefined || seen.length === 0) return NO_JUNCTION_CUTS;
  // The same while the junctions are: `road.ts` hands the same array until they change.
  let byProfile = cutsFound.get(seen);
  if (byProfile === undefined) {
    byProfile = new WeakMap();
    cutsFound.set(seen, byProfile);
  }
  const known = byProfile.get(profile);
  if (known !== undefined) return known;
  const { origin } = input;
  // Its distance on `profile`: the junction's is ride distance.
  const mine = sceneryAnchor(profile)?.origin ?? 0;
  const cuts: number[] = [];
  for (const junction of seen) {
    const at = junction.distance - mine;
    if (!(at >= 0 && at <= profile.totalDistance) || cuts.includes(at)) continue;
    // On the route's own line through the junction, not the drawn road,
    // which rounds the corner a different way on each view.
    const here = localGroundPosition(origin, positionAt(profile, at));
    const there = localGroundPosition(origin, junction.position);
    if (Math.hypot(here.x - there.x, here.z - there.z) > JUNCTION_ON_METRES) continue;
    cuts.push(at);
    // And short of it by the corner the drawn road rounds there, which is
    // another corner on every view: what lies short of that is the same.
    if (at - JUNCTION_CORNER_METRES >= 0) cuts.push(at - JUNCTION_CORNER_METRES);
  }
  const found = cuts.length === 0 ? NO_JUNCTION_CUTS : cuts;
  byProfile.set(profile, found);
  return found;
}

const NO_JUNCTION_CUTS: readonly number[] = [];

/** {@link junctionsOn}'s answers, by the junctions seen and the profile. */
const cutsFound = new WeakMap<readonly JunctionSeen[], WeakMap<RouteProfile, readonly number[]>>();

/**
 * How far short of a junction a village's street is cut a second time,
 * metres: **20** — twice `terrain.ts` §`BEND_SMOOTHING_METRES`, over which the
 * drawn road rounds a corner (and a normal's own step), so the street short
 * of it is laid alike on every view through the junction. Between the two
 * cuts it follows the corner the route takes: the stretch of a village a
 * press still redraws.
 */
const JUNCTION_CORNER_METRES = 2 * BEND_SMOOTHING_METRES;

/**
 * How near a way's junction must stand to a view's own line at the same ride
 * distance to be one of that view's junctions, metres: **3**, inside the
 * narrowest street's half-width.
 */
const JUNCTION_ON_METRES = 3;

/**
 * `road`'s village streets, with every village's street along each way out
 * `reached` that starts past its junction — #3095: `streets.ts` §`streetsAt`
 * on the way's own view, read as the road reads its own, so a street the
 * route takes and the same street as a way out are laid the same.
 *
 * ⚠️ **A street that starts short of the junction is the road's alone.** It
 * runs on from the approach along whichever way the route takes, so its
 * pavements past the junction follow the street a choice takes: the one part
 * of a village a press still moves, and only for a village whose street
 * reaches across a junction.
 *
 * #3319: with the street trees of the streets it adds, each planted against
 * its own way's road (`street-trees.ts` §`streetTreesAt`), never the route's.
 */
function withVillageStreetsOnWays(
  road: readonly VillageStreet[],
  reached: readonly ReachedWay[],
  input: SceneInput,
  seed: number,
): { readonly streets: readonly VillageStreet[]; readonly trees: readonly ScatterItem[] } {
  if (reached.length === 0) return { streets: road, trees: [] };
  const land = input.landClass ?? NO_LAND_CLASS;
  const onWays: VillageStreet[] = [];
  const trees: ScatterItem[] = [];
  for (const { way, toMetres } of reached) {
    const added: VillageStreet[] = [];
    for (const street of streetsAt(
      way.profile,
      input.origin,
      seed,
      way.fromMetres,
      toMetres,
      input.worldCorridor === undefined
        ? NO_PAVEMENT_DATA
        : pavementSides(input.worldCorridor, way.profile, input.origin),
      land,
      undefined,
      undefined,
      junctionsOn(way.profile, input),
    )) {
      if (street.from >= way.fromMetres && !onWays.includes(street)) {
        onWays.push(street);
        added.push(street);
      }
    }
    trees.push(...streetTreesAt(added, way.profile, input.origin, seed, land));
  }
  return { streets: onWays.length === 0 ? road : [...road, ...onWays], trees };
}

/**
 * `road`'s billboards, with every one along each way out `reached` past its
 * junction — #3095: `billboards.ts` §`billboardsAt` on the way's own view.
 * Each carries the road's odometer for the same ride distance, so the nearest
 * are kept of all of them, whichever is the road; and none stands on the road
 * itself, which a board beside a way may near its junction.
 */
function withBillboardsOnWays(
  road: readonly Billboard[],
  reached: readonly ReachedWay[],
  input: SceneInput,
  seed: number,
  land: LandClassMask,
): readonly Billboard[] {
  if (reached.length === 0) return road;
  const onWays: Billboard[] = [];
  for (const { way, toMetres, shift } of reached) {
    for (const board of boardsOnWay(way, input.origin, seed, land)) {
      if (board.along >= toMetres) break;
      if (
        distanceToDrawnRoad(
          input.profile,
          input.origin,
          board.x,
          board.z,
          BOARD_ROAD_CLEARANCE_METRES,
        ) < BOARD_ROAD_CLEARANCE_METRES
      ) {
        continue;
      }
      const along = board.along + shift;
      if (!onWays.some((other) => other.x === board.x && other.z === board.z)) {
        onWays.push({ ...board, along });
      }
    }
  }
  return onWays.length === 0 ? road : [...road, ...onWays];
}

/**
 * The billboards along `way` past its junction, for
 * `scatter.ts` §`SCATTER_WAY_REACH_METRES`, in order along it — #3095:
 * found once a way, and kept for as long as its view is, as
 * `settlements.ts` §`structuresOnWay` keeps its houses.
 */
function boardsOnWay(
  way: ScatterWay,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
): readonly Billboard[] {
  const held = boardsAlongWays.get(way.profile);
  if (
    held?.origin === origin &&
    held.seed === seed &&
    held.land === land &&
    held.fromMetres === way.fromMetres
  ) {
    return held.boards;
  }
  const boards = billboardsAt(
    way.profile,
    origin,
    seed,
    way.fromMetres,
    way.fromMetres + SCATTER_WAY_REACH_METRES,
    land,
  ).filter((board) => board.along >= way.fromMetres);
  boardsAlongWays.set(way.profile, { origin, seed, land, fromMetres: way.fromMetres, boards });
  return boards;
}

/** {@link boardsOnWay}'s, by the way's view. */
const boardsAlongWays = new WeakMap<
  RouteProfile,
  {
    readonly origin: CorridorOrigin;
    readonly seed: number;
    readonly land: LandClassMask;
    readonly fromMetres: number;
    readonly boards: readonly Billboard[];
  }
>();

/**
 * How far from the road's centreline a board along a way out must stand,
 * metres — #3095: the road's half and its verge, and a board's own half-width
 * (`logo-board.ts` §`BILLBOARD_FOOTPRINT`), so none stands in the road.
 */
const BOARD_ROAD_CLEARANCE_METRES = ROAD_CLEARANCE_METRES + BILLBOARD_FOOTPRINT.x;

/**
 * `road`'s other cyclists, with those riding each way out `reached` past its
 * junction — #3095: `scenery-cyclists.ts` §`cyclistsInReach` on the way's own
 * view, for a rider as far along it as along the road, placed on the way's
 * own corridor and drawn line as the road's are on the road's. An encounter
 * is the ride's, so the one past the junction rides whichever street the
 * route takes and every other, and a choice moves none of them.
 */
function withCyclistsOnWays(
  road: readonly SceneryCyclist[],
  reached: readonly ReachedWay[],
  input: SceneInput,
): readonly SceneryCyclist[] {
  const allowed = sceneryCyclistsAllowed(input);
  if (reached.length === 0 || allowed === 'none') return road;
  const riderDistance = drawnRider(input).distance;
  const seed = scatterSeed(input.profile);
  const onWays: SceneryCyclist[] = [];
  for (const { way, shift } of reached) {
    const rider = riderDistance - shift;
    const town = townAt(way.profile, seed, input.mappedTown?.urban ?? NO_URBAN_CLASS);
    const past = cyclistsInReach(way.profile, seed, town, rider).filter(
      (each) => each.along >= way.fromMetres && cyclistKindAllowed(allowed, each.encounter.kind),
    );
    if (past.length === 0) continue;
    const corridor = roadCorridor(way.profile, input.origin, rider);
    const last = corridor.centre[corridor.centre.length - 1];
    const line = input.centreline === true ? undefined : drawnLine(way.profile);
    for (const each of past) {
      if (last === undefined || each.along > last.along) continue;
      onWays.push(cyclistOn(corridor, line, each, each.encounter.lane, input.state.ride.speed));
    }
  }
  return onWays.length === 0 ? road : [...road, ...onWays];
}

/**
 * `placed`, the road's own structures, with those along an open-world ride's
 * ways out (#3051, {@link SceneInput.waysOut}) that a frame carries: the
 * ways' as far along each as the view reaches through its junction, which is
 * `toMetres` on the road, and off the road. Each way's ground is appended to
 * `footprints`, after the road's own, so the natural scenery keeps off both,
 * and each plot the road's ground holds no house on (#4810) to `emptied`, for
 * the same reason.
 *
 * **One budget, and no say in it for which is the road.** Where the road's
 * and the ways' together pass `most`, the buildings are kept before the field
 * boundaries (`settlements.ts` §`BOUNDARY_KINDS`), as `structuresAt` keeps a
 * house before a far wall, and within each the nearest the rider, wherever
 * they stand. Had the road's own been kept first, a junction choice would
 * take the houses off the street it left and stand them along the one it
 * took. `placed` itself where there is no way out: every ride but an
 * open-world one, and a frame of one with no junction in view.
 */
function withStructuresOnWays(
  placed: readonly ScatterItem[],
  input: SceneInput,
  seed: number,
  rider: { readonly x: number; readonly z: number },
  toMetres: number,
  most: number,
  footprints: SettlementFootprint[],
  emptied: ScatterItem[],
  land: LandClassMask,
  countryside: Countryside,
): readonly ScatterItem[] {
  const ways = input.waysOut;
  if (ways === undefined || ways.length === 0) return placed;
  const town = input.lotsOff === true ? null : (input.mappedTown ?? NO_MAPPED_TOWN);
  // Both views count ride distance from their own first sample.
  const rides = sceneryAnchor(input.profile)?.origin ?? 0;
  const onWays: ScatterItem[] = [];
  const boundaries: boolean[] = [];
  for (const way of ways) {
    const built = structuresOnWay(way, input.origin, seed, land, town, countryside);
    // As far along the way as this frame's view reaches through its junction.
    const reach = toMetres - ((sceneryAnchor(way.profile)?.origin ?? 0) - rides);
    const within = structuresWithin(built, reach);
    // #4810: a plot the road's ground holds no house on is left empty.
    const onRoad = builtOnTheRoad(built, input, seed, land);
    emptied.push(...onRoad.empty);
    for (let index = 0; index < within.items; index += 1) {
      const item = onRoad.items[index];
      if (item === undefined) continue;
      onWays.push(item);
      boundaries.push(built.boundaries[index] as boolean);
    }
    for (let index = 0; index < within.footprints; index += 1) {
      footprints.push(built.footprints[index] as SettlementFootprint);
    }
  }
  if (onWays.length === 0) return placed;
  // The budget first, and only then each of the ways' held off THIS road by
  // the clearance its own structures keep, since a way leaves the road at its
  // junction. `sceneFrame` stands them all on the frame's ground.
  const clear = (item: ScatterItem): boolean =>
    structureClearance(input.profile, input.origin, item) >= ROAD_CLEARANCE_METRES;
  if (placed.length + onWays.length <= most) return [...placed, ...onWays.filter(clear)];
  // A building before a field boundary, and the nearest the rider of each.
  const all = [...placed, ...onWays];
  const order = new Float64Array(all.length);
  for (let index = 0; index < all.length; index += 1) {
    const item = all[index] as ScatterItem;
    const boundary =
      index < placed.length
        ? BOUNDARY_KINDS.has(item.kind as StructureKind)
        : (boundaries[index - placed.length] as boolean);
    order[index] =
      Math.hypot(item.x - rider.x, item.z - rider.z) + (boundary ? FIELD_BOUNDARIES_AFTER : 0);
  }
  const kept: ScatterItem[] = [];
  for (const index of Array.from(order.keys())
    .sort((first, second) => (order[first] as number) - (order[second] as number))
    .slice(0, Math.max(0, most))) {
    const item = all[index] as ScatterItem;
    if (index < placed.length || clear(item)) kept.push(item);
  }
  return kept;
}

/**
 * Every structure {@link builtOnTheRoad} has stood along a way — #4928: the ones
 * whose plots were planned on another road's ground than the frame draws. By the
 * item, which is one for as long as its way's view is, and never a field on it
 * (`landform.ts` §`standingOnGround`: one more shape of item allocates).
 */
const alongWays = new WeakSet<ScatterItem>();

/** How far apart two buildings' places are, in metres, before their outlines need no asking. */
const CROWDED_WITHIN_METRES = 50;

/** {@link crowdedOnWays}' answer for a frame with no way out: every route's, made once. */
const NONE_CROWDED: ReadonlySet<ScatterItem> = new Set();

/**
 * The buildings of `items` along a way out, with no house model, that another
 * building **the frame draws** stands in the place of — #4928: by their outlines
 * in plan, so whichever of their streets is the road ridden. @see footingOnWay
 *
 * Two that stand in each other's place where the ground falls away under both
 * would each be left out for the other, and the corner would hold neither. So
 * `stands`, which gives those of a list this frame's ground keeps, is asked with
 * every one of them crowded, and of those it leaves out one stays wherever
 * nothing that is drawn is in its place: the first by {@link inPlaceOrder},
 * which is theirs and not the rider's, so a frame and the next keep the same one.
 *
 * ⚠️ **But never one this frame draws no ground under**, which stands nowhere
 * however little is asked of it: kept in the place of its neighbour, it left the
 * neighbour out for a building the rider cannot see.
 *
 * Exported for `crowded-on-ways.test.ts`, which says with `isOnAWay` which
 * buildings are along a way out.
 */
export function crowdedOnWays(
  items: readonly ScatterItem[],
  stands: (
    asked: readonly ScatterItem[],
    crowded: ReadonlySet<ScatterItem>,
  ) => readonly ScatterItem[],
  isOnAWay: (item: ScatterItem) => boolean = (item) => alongWays.has(item),
): ReadonlySet<ScatterItem> {
  const buildings = items.filter(({ kind }) => isBuiltKind(kind));
  /** Each crowded building, with every one that stands in its place. */
  const crowds = new Map<ScatterItem, readonly ScatterItem[]>();
  for (const item of buildings) {
    if (item.house !== undefined || !isOnAWay(item)) continue;
    const own = STRUCTURE_FOOTPRINTS[item.kind as StructureKind];
    const inItsPlace = buildings.filter((other) => {
      if (other === item) return false;
      if (Math.hypot(other.x - item.x, other.z - item.z) > CROWDED_WITHIN_METRES) return false;
      const outline = groundedFootprintOf(other);
      return outline !== undefined && footprintsMeet(item, own, other, outline, 0);
    });
    if (inItsPlace.length > 0) crowds.set(item, inItsPlace);
  }
  if (crowds.size === 0) return NONE_CROWDED;
  const crowded = new Set(crowds.keys());
  const asked = [...new Set([...crowds].flatMap(([item, others]) => [item, ...others]))];
  const drawn = keptOf(asked, stands(asked, crowded));
  const out = asked.filter((item) => crowded.has(item) && !drawn.has(item)).sort(inPlaceOrder);
  // With nothing in its place, all but one past the ground drawn stand.
  const onGround = out.length === 0 ? drawn : keptOf(out, stands(out, NONE_CROWDED));
  for (const item of out) {
    if (!onGround.has(item)) continue;
    if (crowds.get(item)?.some((other) => drawn.has(other)) === true) continue;
    crowded.delete(item);
    drawn.add(item);
  }
  return crowded;
}

/** Which of `asked` are in `kept`, `landform.ts` §`standingOnGround`'s answer for them: in their order, some at another height. */
function keptOf(asked: readonly ScatterItem[], kept: readonly ScatterItem[]): Set<ScatterItem> {
  const found = new Set<ScatterItem>();
  let next = 0;
  for (const item of asked) {
    const stood = kept[next];
    if (stood?.x !== item.x || stood.z !== item.z || stood.kind !== item.kind) continue;
    found.add(item);
    next += 1;
  }
  return found;
}

/** An order of buildings by where they stand and nothing else, for {@link crowdedOnWays}. */
function inPlaceOrder(first: ScatterItem, second: ScatterItem): number {
  return first.x - second.x || first.z - second.z;
}

/** {@link builtOnTheRoad}'s, by what was built along the way. */
const builtOnRoads = new WeakMap<StructuresOnWay, BuiltOnRoad>();

/** @see builtOnTheRoad */
interface BuiltOnRoad {
  readonly road: RouteProfile;
  /** Each of its structures as it stands, `undefined` for a plot left empty. */
  readonly items: readonly (ScatterItem | undefined)[];
  /** The plots left empty. */
  readonly empty: readonly ScatterItem[];
}

/**
 * What stands along a way, each plot as the ground of the road being ridden
 * lets it stand (`settlements.ts` §`plotOnRoad`) — #4810: asked once for a way
 * and a road, and again only when the road is another, at a choice, a U-turn
 * or a trim.
 */
function builtOnTheRoad(
  built: StructuresOnWay,
  input: SceneInput,
  seed: number,
  land: LandClassMask,
): BuiltOnRoad {
  const held = builtOnRoads.get(built);
  if (held?.road === input.profile) return held;
  const items = built.items.map((item) =>
    plotOnRoad(item, input.profile, input.origin, seed, land),
  );
  for (const item of built.items) alongWays.add(item);
  const empty = built.items.filter((_, index) => items[index] === undefined);
  const on = { road: input.profile, items, empty };
  builtOnRoads.set(built, on);
  return on;
}

/**
 * What {@link withStructuresOnWays} adds to a field boundary's distance from
 * the rider to order it after every building: further than any frame reaches.
 */
const FIELD_BOUNDARIES_AFTER = 1e6;

/**
 * The mapped buildings, with the rider's chunk and drawn place, and since
 * #2429 the road ahead a refill ranks them by. @see SceneFrame.mappedBuildings
 */
function mappedInView(
  buildings: MappedBuildings,
  corridor: RoadCorridor,
  riderDistance: number,
  branches: Float32Array | undefined,
): MappedBuildingsInView {
  const here = placeOnCorridor(corridor, riderDistance);
  const road = routeAhead(corridor, riderDistance);
  // #2902: the ways on not taken after the road ahead, a `NaN` pair between,
  // which `rankFrom` measures no segment across.
  let ahead = road;
  if (branches !== undefined && branches.length >= 2) {
    ahead = new Float32Array(road.length + 2 + branches.length);
    ahead.set(road);
    ahead[road.length] = Number.NaN;
    ahead[road.length + 1] = Number.NaN;
    ahead.set(branches, road.length + 2);
  }
  return {
    buildings,
    chunk: mappedChunk(riderDistance),
    x: here.x,
    z: here.z,
    ahead,
  };
}

/**
 * The drawn road from `riderDistance` {@link MAPPED_RANKED_AHEAD_METRES} on,
 * a point every {@link MAPPED_AHEAD_STEP_METRES}, as `x, z` pairs — #2429.
 * Read off the corridor, so it is the road this frame drew; past the end of a
 * point-to-point route its points stand on the last one.
 */
function routeAhead(corridor: RoadCorridor, riderDistance: number): Float32Array {
  const steps = Math.round(MAPPED_RANKED_AHEAD_METRES / MAPPED_AHEAD_STEP_METRES);
  const ahead = new Float32Array((steps + 1) * 2);
  for (let step = 0; step <= steps; step += 1) {
    const at = placeOnCorridor(corridor, riderDistance + step * MAPPED_AHEAD_STEP_METRES);
    ahead[step * 2] = at.x;
    ahead[step * 2 + 1] = at.z;
  }
  return ahead;
}

/**
 * The nearest the camera's target is ever put, in metres: **10** — #1994.
 * @see cameraPose
 *
 * Both the nearest point up the ROUTE a tight bend draws the target in to,
 * and, past the end of a point-to-point route — where the corridor clamps on
 * its final point and there is no road to look at — the nearest it is put to
 * the point the camera stands behind, along the same line. Nearer, the camera
 * would tip down at its own rider's front wheel; at 10 m it is pitched 7.9°
 * down, against 3.9° on the flat.
 */
const CAMERA_TARGET_NEAREST_METRES = 10;

/**
 * The farthest off the middle of the frame, seen from the eye, a bend may put
 * the rider: **20°** — #1994. @see cameraPose
 *
 * Inside the 24.7° half-width an upright phone sees (`camera.ts`
 * §`verticalHalfTangent`), so the rider stays in every frame a device draws;
 * a leaning rider leans INTO the bend, toward the middle.
 */
const RIDER_OFF_AXIS_RADIANS = (20 * Math.PI) / 180;

/**
 * Where the chase camera looks from, and what it looks at.
 *
 * `lateralMetres` is how far across the road the rider is drawn, positive on
 * the road's own normal side (#499); the camera is moved across with them.
 *
 * Everything is read off the corridor's own centreline rather than a stored
 * bearing, so the camera and the road cannot disagree. A separately-computed
 * bearing is the kind of second source of truth that drifts by a frame and
 * reads as the camera lagging the corner.
 *
 * ⚠️ **The camera LOOKS AT THE ROAD ahead — #1994.** Until then the target was
 * {@link CAMERA_TARGET_AHEAD_METRES} straight on along the tangent of the
 * corridor piece under the rider, which in a tight bend is a field or a
 * junction. Now:
 *
 * - the **eye** is where it always was, {@link CAMERA_BEHIND_METRES} straight
 *   back from the rider along the road's tangent there;
 * - the **target** is ON the road, on the rider's line (moved across by the
 *   same `lateralMetres` along that point's own normal), the farthest up the
 *   ROUTE — up to {@link CAMERA_TARGET_AHEAD_METRES}, and no nearer than
 *   {@link CAMERA_TARGET_NEAREST_METRES} — that keeps the rider within
 *   {@link RIDER_OFF_AXIS_RADIANS} of the middle of the frame. On a straight,
 *   and through any bend gentler than about 30 m of radius, that is the full
 *   25 m; through a 20 m one it is about 18 m, through a 10 m hairpin 10 m;
 * - the **heading** is from the eye to the target, and the pose's `x`/`z` are
 *   the point on that line {@link CAMERA_BEHIND_METRES} past the eye — so
 *   `camera.ts` §`cameraRig`, and every cull in `three-renderer.ts` that puts
 *   the eye behind `x`/`z` along the heading, see the camera that is drawn. On
 *   a straight that point is the rider and nothing changes.
 *
 * ⚠️ **Why the eye does not swing round with the view.** An eye swung round
 * behind the rider on the line to the target keeps the rider in the middle of
 * the frame, and stands up to 5 m from the centreline in a 20 m hairpin, over
 * the pavement: `near-field-street.test.ts` (#545) measured its near plane
 * cutting mapped walls and people at every aspect up to a 21 : 9 phone. Kept
 * where it was, the eye is where #545 holds it, and the rider is drawn a little
 * toward the OUTSIDE of a bend instead; and kept where it was with the target
 * 25 m on regardless, a 10 m hairpin put the rider out of the frame altogether,
 * which is what the shortened look-ahead is for.
 *
 * Where even {@link CAMERA_TARGET_NEAREST_METRES} up the road is further off
 * the axis than that — a hairpin tighter than about 10 m, a turnaround where
 * the road comes back past the rider — the target is that nearest point, and
 * the damping turns the camera round with the road.
 *
 * Undamped: this is a function of one frame, and `GameView` damps the heading
 * across frames (`camera.ts` §`dampedHeading`, §`turnedPose`).
 *
 * `eyeLateralMetres`, since #2396, stands the eye that far across the road
 * instead of behind the rider: a Delivery round moves it off a parked car it
 * is alongside (`delivery/camera-clear.ts`). The target is still on the
 * rider's line. Absent, it is `lateralMetres`, and the pose is the one every
 * ride drew before.
 */
export function cameraPose(
  corridor: RoadCorridor,
  atDistance: number,
  lateralMetres: number,
  eyeLateralMetres: number = lateralMetres,
  path?: DrawnLine,
): CameraPose {
  const pose = roadPose(corridor, atDistance, lateralMetres, eyeLateralMetres, path);
  // #3122: through a one-point U-turn the camera pivots on the rider instead.
  const share = path === undefined ? 0 : uTurnPivotShare(path, atDistance);
  if (!(share > 0) || path === undefined) return pose;
  const rider = chaseRider(corridor, atDistance, lateralMetres, path);
  return pivotedOnRider(pose, rider, share);
}

/**
 * How much of the way the chase camera is pivoted on the drawn rider at
 * `atDistance`, nought to one — #3122: one through a recorded one-point
 * U-turn (`drawn-line.ts` §`uTurns`), eased in over
 * {@link U_TURN_CAMERA_METRES}' `easedIn` before the road the camera looks at
 * reaches the U-turn, and handed back over its `handedBack` once the road
 * behind the rider is straight again. Nought on a line with none.
 *
 * The U-turn is found where `drawn-line.ts` §`drawnLineAt` draws it, on the
 * route position the odometer wraps to, so on a loop it pivots on every lap
 * and not only the first.
 */
function uTurnPivotShare(path: DrawnLine, atDistance: number): number {
  const { profile } = path;
  const resolution: number = profile.resolution;
  const { easedIn, handedBack } = U_TURN_CAMERA_METRES;
  let most = 0;
  for (const sample of path.uTurns) {
    const turning = sample * resolution;
    const from = profile.loop ? distanceOnRoute(profile, atDistance) : atDistance;
    // The U-turn is ridden from one sample before the turning point to one
    // after it (`drawn-line.ts` §`uTurned`).
    const begins = turning - resolution - CAMERA_TARGET_AHEAD_METRES;
    const ends = turning + resolution + CAMERA_TARGET_AHEAD_METRES;
    const into = smoothstep01((from - (begins - easedIn)) / easedIn);
    const out = 1 - smoothstep01((from - ends) / handedBack);
    most = Math.max(most, Math.min(into, out));
  }
  return most;
}

/**
 * Over how much road the chase camera is brought onto the rider before a
 * one-point U-turn, and handed back after it, in metres: **10** and **15** —
 * #3122. @see uTurnPivotShare
 *
 * ⚠️ **What the pivot is for.** Through a recorded U-turn the frame's own pose
 * (`roadPose`) is the wrong camera twice over. Its eye stands on the drawn
 * path {@link CAMERA_BEHIND_METRES} back (#2422), which round a turn a few
 * metres across is on the other leg, BESIDE the rider; and it looks at the
 * nearest road ten metres up the route (#1994), which comes back past the
 * rider, so it looks across the road. On the synthetic 174° coast turnaround
 * (`turnaround-coast.test.ts`) the eye was 1.2 m behind the rider and 1.9 m
 * to the side, and stepped 0.3 m in one frame at 30 km/h: the owner's "camera
 * beside the rider, low, looking sideways". Pivoted on the rider, along the
 * rider's own heading, `camera.ts` §`turnedPose` swings the eye round behind
 * them at the damped rate, {@link CAMERA_BEHIND_METRES} back, and the rider's
 * heading turns no faster than that rate (#3045). 10 m is about a second at
 * 30 km/h; 15 m is #3066's hand-back after a pressed U-turn. Not measured
 * optima.
 */
const U_TURN_CAMERA_METRES = { easedIn: 10, handedBack: 15 } as const;

/** A smoothstep of `value`, clamped to nought and one. */
function smoothstep01(value: number): number {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}

/**
 * `pose` moved `share` of the way to the camera that pivots on the drawn
 * `rider` and looking the way they ride — #3122. How far it looks is the
 * frame's own, which `GameView` damps (`camera.ts` §`dampedLookAhead`), at the
 * rider's own height: along the rider's heading at the tip of a U-turn there
 * is no road to read one off. @see U_TURN_CAMERA_METRES
 */
function pivotedOnRider(
  pose: CameraPose,
  rider: ReturnType<typeof chaseRider>,
  share: number,
): CameraPose {
  const keep = 1 - share;
  const headingX = pose.headingX * keep + rider.tangent.headingX * share;
  const headingZ = pose.headingZ * keep + rider.tangent.headingZ * share;
  const length = Math.hypot(headingX, headingZ);
  const look =
    length > 1e-6 ? { headingX: headingX / length, headingZ: headingZ / length } : rider.tangent;
  return {
    x: pose.x * keep + rider.x * share,
    y: pose.y,
    z: pose.z * keep + rider.z * share,
    ...look,
    targetAheadMetres: pose.targetAheadMetres,
    eyeRoadY: pose.eyeRoadY * keep + rider.y * share,
    targetRoadY: pose.targetRoadY * keep + rider.y * share,
  };
}

/**
 * `pose` pivoted on a group ride's rider where they are drawn going round a
 * turnaround (`group-turn.ts`) — #4796, as #3122 pivots it on a rider drawn
 * round a U-turn of the drawn path: the road's own pose stands behind the
 * rider's place on the FOLD, which the rider is no longer drawn on, and
 * swings through half a turn in the fold's last few metres. `pose` itself
 * everywhere else.
 */
export function roundTheGroupTurn(pose: CameraPose, rider: PlacedRider | undefined): CameraPose {
  const round = rider?.round;
  if (rider === undefined || round === undefined) return pose;
  return pivotedOnRider(
    pose,
    {
      x: round.x,
      y: rider.marker.y,
      z: round.z,
      tangent: { headingX: round.headingX, headingZ: round.headingZ },
    },
    round.share,
  );
}

/** {@link cameraPose} as it is everywhere but round a one-point U-turn. */
function roadPose(
  corridor: RoadCorridor,
  atDistance: number,
  lateralMetres: number,
  eyeLateralMetres: number,
  path?: DrawnLine,
): CameraPose {
  const rider = chaseRider(corridor, atDistance, lateralMetres, path);
  const { tangent } = rider;
  // #2396: the eye stands behind the rider, or across the road from there
  // where a Delivery round moves it off a parked car (`SceneInput.cameraLateral`).
  // The target below stays on the rider's line either way.
  const behind =
    eyeLateralMetres === lateralMetres ? rider : chaseRider(corridor, atDistance, eyeLateralMetres);
  // #2422: on a drawn path the eye stands ON it, the chase distance back —
  // on the tarmac the rider has just ridden — held a little in from the kerb
  // (@see eyeOnDrawnPath).
  const eyeOnPath =
    path === undefined ? undefined : eyeOnDrawnPath(path, atDistance - CAMERA_BEHIND_METRES);
  const eyeX = eyeOnPath?.x ?? behind.x - tangent.headingX * CAMERA_BEHIND_METRES;
  const eyeZ = eyeOnPath?.z ?? behind.z - tangent.headingZ * CAMERA_BEHIND_METRES;
  // The axis the rider is kept near is the eye's line to them: the tangent,
  // except where the eye stands on a drawn path behind them.
  const toRider = Math.hypot(rider.x - eyeX, rider.z - eyeZ);
  const axis =
    eyeOnPath === undefined || !(toRider > 1e-6)
      ? tangent
      : { headingX: (rider.x - eyeX) / toRider, headingZ: (rider.z - eyeZ) / toRider };
  const target = roadTarget(corridor, atDistance, lateralMetres, axis, eyeX, eyeZ, path);
  const dx = target.x - eyeX;
  const dz = target.z - eyeZ;
  const range = Math.hypot(dx, dz);
  const look = range > 1e-6 ? { headingX: dx / range, headingZ: dz / range } : tangent;
  return {
    x: eyeX + look.headingX * CAMERA_BEHIND_METRES,
    y: rider.y,
    z: eyeZ + look.headingZ * CAMERA_BEHIND_METRES,
    ...look,
    targetAheadMetres: target.pastTheEnd
      ? Math.max(range - CAMERA_BEHIND_METRES, CAMERA_TARGET_NEAREST_METRES)
      : Math.max(range - CAMERA_BEHIND_METRES, 1),
    // #424 — the two heights the camera pitches by, read off the SAME corridor
    // the road is drawn from, so the gaze and the tarmac cannot disagree.
    // `camera.ts` §`cameraRig` says why these are the road's real heights and
    // not the local grade extrapolated: approaching a crest the grade is still
    // +8 % while the road 25 m on has already flattened.
    //
    // `placeOnCorridor` clamps at both ends, and the corridor reaches 60 m
    // behind the rider and 400 m ahead, so both reads are inside it everywhere
    // except the first 4.5 m and the last 25 m of a point-to-point route —
    // where they settle on the first or last point and the gaze goes level.
    // ⚠️ On a drawn path, the road's height under the eye where it stands
    // (@see drawnHeight) — #2470. `cameraRig` stands the eye 2 m over
    // `eyeRoadY`, so this sets the eye's HEIGHT as well as the pitch. Read
    // at the odometer's place, the eye stood up to 0.30 m off 2 m over the
    // road under it on an 8 % climb through a corner, because the pacing
    // draws the eye metres along the road from that place.
    // `drawn-line.test.ts` holds it to 7 cm. `landform.test.ts`' far-leg
    // tests were re-derived for this eye: its climb test's road-facing check
    // and its crease test's bound against the ground's own steps.
    eyeRoadY:
      path === undefined
        ? placeOnCorridor(corridor, atDistance - CAMERA_BEHIND_METRES).y
        : drawnHeight(corridor, path, atDistance - CAMERA_BEHIND_METRES, { x: eyeX, z: eyeZ }),
    targetRoadY: target.y,
  };
}

/**
 * Where the chase camera's rider is, and which way the road runs there — #1994.
 *
 * The corridor at `atDistance`, moved across by `lateralMetres` along the
 * road's own normal (#499), NOT rolled with the lean (out of scope, and a
 * rolling horizon on a phone is the fastest way to make somebody feel ill).
 * {@link cameraPose} stands its eye behind it along `tangent`; the demo's
 * tour (`demo/camera-tour.ts`) points its other shots at it, because since
 * #1994 the pose's own `x`/`z` are the rider only on a straight.
 */
export function chaseRider(
  corridor: RoadCorridor,
  atDistance: number,
  lateralMetres: number,
  path?: DrawnLine,
): {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly tangent: { readonly headingX: number; readonly headingZ: number };
} {
  const here = placeOnCorridor(corridor, atDistance);
  if (path !== undefined) {
    // #2422: the rider's own place on the drawn path, and the path's own
    // direction — continuous, where the corridor's steps at every point —
    // moved off it, along its normal, by whatever keeps level riders apart,
    // exactly as `markerAt` moves the rider's marker.
    const on = drawnLineAt(path, clampedTo(corridor, atDistance));
    const aside = lateralMetres - lineOffsetAt(path, atDistance);
    const x = on.x - on.headingZ * aside;
    const z = on.z + on.headingX * aside;
    return {
      x,
      // At the road's height where they are drawn, not at the odometer's.
      y: drawnHeight(corridor, path, atDistance, { x, z }),
      z,
      tangent: on,
    };
  }
  const tangent = headingAt(corridor, here.index);
  return {
    x: here.x - tangent.headingZ * lateralMetres,
    y: here.y,
    z: here.z + tangent.headingX * lateralMetres,
    tangent,
  };
}

interface RoadTarget {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Whether this is the end of a point-to-point route, clamped onto, rather than road. */
  readonly pastTheEnd: boolean;
}

/**
 * The point on the road the camera looks at — #1994. @see cameraPose
 *
 * The farthest point from {@link CAMERA_TARGET_NEAREST_METRES} to
 * {@link CAMERA_TARGET_AHEAD_METRES} up the route that keeps the rider within
 * {@link RIDER_OFF_AXIS_RADIANS} of the axis: down from the full look-ahead a
 * metre at a time to the first that does, then halved six times between it
 * and the metre beyond, so the target slides along the road by centimetres
 * from one frame to the next rather than stepping a metre. Where none does,
 * the nearest. Since #2989 the full look-ahead is not a hard cap: the search
 * starts {@link CAMERA_TARGET_EASE_METRES} past it and the look-ahead is
 * eased onto it ({@link easedReach}), so the target's speed along the road
 * does not change at once where the bend stops binding.
 */
function roadTarget(
  corridor: RoadCorridor,
  atDistance: number,
  lateralMetres: number,
  tangent: { readonly headingX: number; readonly headingZ: number },
  eyeX: number,
  eyeZ: number,
  path?: DrawnLine,
): RoadTarget {
  const { centre } = riddenRoad(corridor);
  const at = (reach: number): RoadTarget => {
    const placed = placeOnCorridor(corridor, atDistance + reach);
    // Past a point-to-point route's end the corridor's points all clamp onto
    // its last one, so the piece the target is on has no length and no
    // direction: the rider's own stands in for it.
    const from = centre[placed.index] as CorridorPoint;
    const to = centre[placed.index + 1];
    const pastTheEnd = to === undefined || Math.hypot(to.x - from.x, to.z - from.z) < 1e-6;
    if (path !== undefined) {
      // #2422: ON the drawn path, the line the rider will ride, which is
      // smooth where the road's own centreline wanders with the track.
      const ahead = drawnLineAt(path, clampedTo(corridor, atDistance + reach));
      return {
        x: ahead.x,
        y: drawnHeight(corridor, path, atDistance + reach, ahead),
        z: ahead.z,
        pastTheEnd,
      };
    }
    const across = pastTheEnd ? tangent : headingAt(corridor, placed.index);
    return {
      x: placed.x - across.headingZ * lateralMetres,
      y: placed.y,
      z: placed.z + across.headingX * lateralMetres,
      pastTheEnd,
    };
  };
  // The eye looks at the rider along the tangent, so the rider is within the
  // bound of an axis through `point` when the angle between them is.
  const keepsRider = (point: { readonly x: number; readonly z: number }): boolean => {
    const dx = point.x - eyeX;
    const dz = point.z - eyeZ;
    const along = dx * tangent.headingX + dz * tangent.headingZ;
    const across = dx * tangent.headingZ - dz * tangent.headingX;
    return Math.abs(Math.atan2(across, along)) <= RIDER_OFF_AXIS_RADIANS;
  };
  // The farthest that keeps the rider, looked for past the full look-ahead
  // by the ease's width, then eased onto it (@see easedReach).
  const farthest = (): number => {
    let reach = CAMERA_TARGET_AHEAD_METRES + CAMERA_TARGET_EASE_METRES;
    if (keepsRider(at(reach))) return reach;
    while (reach > CAMERA_TARGET_NEAREST_METRES) {
      const beyond = reach;
      reach = Math.max(CAMERA_TARGET_NEAREST_METRES, reach - 1);
      if (keepsRider(at(reach))) {
        let near = reach;
        let far = beyond;
        for (let halving = 0; halving < 6; halving += 1) {
          const middle = (near + far) / 2;
          if (keepsRider(at(middle))) near = middle;
          else far = middle;
        }
        return near;
      }
    }
    return reach;
  };
  return at(Math.max(CAMERA_TARGET_NEAREST_METRES, easedReach(farthest())));
}

/**
 * How wide the ease is between the look-ahead a bend allows and the full
 * {@link CAMERA_TARGET_AHEAD_METRES}, metres: **4** — #2989. @see easedReach
 *
 * ⚠️ **Why there is one.** Through a bend the look-ahead is the farthest
 * that keeps the rider near the frame's middle, and it grows fast as the
 * rider comes out: the target slides along the road several times the
 * rider's speed. Capped hard at 25 m, it stopped sliding in one frame where
 * the cap took over, and the target's step changed by 0.30 m from one 60 fps
 * frame to the next at 30 km/h and 0.45 m at 40, through a junction drawn
 * from map streets — over ADR 0089 C-4's 0.25 m (#2989,
 * `open-world/rolling-camera.test.ts`). Measured at 40 km/h against the width:
 * 0.136 m at 1 m, 0.122 m at 2 m, **0.095 m at 4 m**, 0.086 m at 6 m. Past
 * 4 m it buys little, and the look-ahead it gives up just short of the cap
 * is at most a quarter of the width: 1 m.
 */
const CAMERA_TARGET_EASE_METRES = 4;

/**
 * The look-ahead for a bend that allows `allowed`: the lesser of it and
 * {@link CAMERA_TARGET_AHEAD_METRES}, eased where the two are within
 * {@link CAMERA_TARGET_EASE_METRES} of each other — #2989. A quadratic smooth
 * minimum: exactly the lesser outside the ease, at most a quarter of the
 * width under it inside, and with a slope that runs from one to nought
 * across it, so the look-ahead's rate changes over the ease rather than at
 * once. On a straight, where the bend allows more than the full look-ahead
 * and the width, it is the full 25 m.
 */
function easedReach(allowed: number): number {
  const full = CAMERA_TARGET_AHEAD_METRES;
  const width = CAMERA_TARGET_EASE_METRES;
  const near = Math.max(width - Math.abs(full - allowed), 0) / width;
  return Math.min(full, allowed) - (near * near * width) / 4;
}

/**
 * Which way the road runs at a corridor point.
 *
 * ⚠️ **One function, because since #349 two things need it**: the camera, and
 * the rider's marker — and until #4992 every other, which `terrain.ts`
 * §`roadHeadingAt` now lays, eased from piece to piece. A second copy would be the *"separately
 * computed value that can drift"* #94's third criterion forbids, arrived at
 * from the side — and it would drift by exactly the amount that puts a rider on
 * a bicycle at an angle to the road they are on.
 *
 * ⚠️ The heading is taken between the two corridor POINTS either side rather
 * than from the interpolated position to the next one, and that is not a
 * simplification: a camera sitting exactly on `ahead` would have a zero-length
 * direction and fall through to the arbitrary north below, which is a camera
 * that snaps sideways once per corridor point.
 */
function headingAt(
  corridor: RoadCorridor,
  index: number,
): { readonly headingX: number; readonly headingZ: number } {
  const { centre } = riddenRoad(corridor);
  const from = centre[index] as CorridorPoint;
  const ahead = centre[Math.min(centre.length - 1, index + 1)];
  const dx = (ahead?.x ?? from.x + 1) - from.x;
  const dz = (ahead?.z ?? from.z) - from.z;
  const length = Math.hypot(dx, dz);
  // A stationary rider at the very end of a point-to-point route has no next
  // point, so the heading would be (0, 0) and the camera would look at itself.
  // Facing north is arbitrary and is better than a degenerate look-at, which
  // three resolves to NaN and renders as a black screen.
  return {
    headingX: length > 0 ? dx / length : 0,
    headingZ: length > 0 ? dz / length : 1,
  };
}

/**
 * The most a drawn rider is turned off the road's heading toward the way its
 * place on the line moves: **12°** — #1995.
 *
 * A judgement, not a measurement, and the reason is the camera. A rider moving
 * across the road by the width of a lane over a few bicycle lengths, the most
 * the line does outside a hairpin, points about 10° off it; in a hairpin the
 * drawn line can cross the road far faster, and facing all of that stood the
 * bicycle side-on to the road (#1995's review on the owner's course). 12° keeps
 * every ordinary change of line drawn as it is and reads, from the chase
 * camera, as a bicycle pointing along the road.
 */
export const FACING_TURN_LIMIT_RADIANS = (12 * Math.PI) / 180;

/**
 * How far a rider is drawn turned off the road, given the angle its drawn
 * place moves at off the road — #1995: that angle where it is small, and never
 * more than {@link FACING_TURN_LIMIT_RADIANS}, by a smooth saturation
 * (`limit · tanh(angle / limit)`), so the turn has no kink where it starts to
 * be held back.
 */
export function facingTurn(motion: number): number {
  return FACING_TURN_LIMIT_RADIANS * Math.tanh(motion / FACING_TURN_LIMIT_RADIANS);
}

/**
 * How far apart, side to side, two riders level on the road are drawn: **1.2 m**
 * between their middles — two handlebars 0.4 m wide and 0.8 m of air between
 * them. #499: every rider used to be on the centreline, so two level riders
 * were drawn inside each other.
 */
const SIDE_BY_SIDE_METRES = 1.2;

/**
 * Over how much road a pair stops being level: from {@link BICYCLE_LENGTH_METRES}
 * apart, where a bicycle could first overlap another, to **2 m** beyond that.
 * Inside the length they are {@link SIDE_BY_SIDE_METRES} apart; beyond the
 * fade they ride the line; between, they ease across, so no rider jumps
 * sideways as another passes. At every gap either the bicycles are a length
 * apart along the road or they are a handlebar clear of each other across it.
 */
const LEVEL_FADE_METRES = 2;

/**
 * How far behind a rider a Delivery round steered (#1820) another rider is held
 * aside of them: until its front wheel is level with the chase camera's eye,
 * {@link CAMERA_BEHIND_METRES} + {@link BICYCLE_FRONT_METRES} = **5.36 m** —
 * #1863. Nearer than that, some of it is between the camera and the rider,
 * large in the foreground; beyond it, it eases back to its own line over
 * {@link LEVEL_FADE_METRES}, wholly behind the eye, where no frame shows it.
 * At 30 km/h the hold and the fade are 0.9 s of road.
 *
 * Exact on a straight. `behind` is measured along the road, while the eye sits
 * {@link CAMERA_BEHIND_METRES} straight back along the rider's heading, so on a
 * bend the front wheel is level with the eye only to within a fraction of a
 * metre (about 0.5 m sideways on a 20 m hairpin, outside the frustum).
 */
const HELD_BEHIND_METRES = CAMERA_BEHIND_METRES + BICYCLE_FRONT_METRES;

/**
 * How far from the centre a rider is ever drawn: **3.2 m** — half a handlebar
 * and 0.1 m inside the 7 m road's edge. Wider than the line's own
 * {@link LINE_LIMIT_METRES}, because a rider moved aside for another has to go
 * somewhere.
 */
const DRAWN_LIMIT_METRES = ROAD_WIDTH_METRES / 2 - RIDER_HALF_WIDTH_METRES - 0.1;

/**
 * How much of the line a level rider gives up to make room: the share that
 * keeps a rider {@link SIDE_BY_SIDE_METRES} off the line on the road —
 * `1 − (3.2 − 1.2) / 2.9 ≈ 0.31`. Derived, so the three constants above cannot
 * disagree about whether a pair fits.
 */
const LINE_GIVEN_UP = 1 - (DRAWN_LIMIT_METRES - SIDE_BY_SIDE_METRES) / LINE_LIMIT_METRES;

/**
 * Which side of the line each kind moves to when it is level with another:
 * the rider keeps to the line (brought toward the centre only by
 * {@link LINE_GIVEN_UP}, to leave the others room), the bot moves to the
 * normal's negative side and the ghost to its positive side, so all three level
 * at once are three abreast.
 */
const LEVEL_LANES: Readonly<Record<RiderMarker['kind'], number>> = {
  rider: 0,
  bot: -1,
  ghost: 1,
  // #783: a remote rider's side is its own (`Rider.lane`, by rider id), so two
  // of them level with each other are not drawn in one place.
  remote: 1,
};

/**
 * The riders of one frame on `corridor` — what {@link sceneFrame} draws as its
 * markers, rider first, and the one place it gets them.
 *
 * Its own export so that a test sweeping hundreds of rider positions can place
 * the riders without building the scenery, the ground and the water beside
 * them each time — nine tenths of a frame, none of which a marker reads (#588).
 * `line-on-the-road.test.ts` checks that it and `sceneFrame` agree.
 */
export function placedRiders(input: SceneInput, corridor: RoadCorridor): readonly PlacedRider[] {
  // #499. Computed once per route and cached against the profile object
  // (`racing-line.ts` §`racingLine`), so this is the first frame's cost only.
  // #2422: the drawn path's line wherever the riders are eased, which is the
  // line they are drawn on; `racingLine` where they are not.
  const line =
    input.centreline === true ? undefined : (easingLine(input) ?? racingLine(input.profile));
  return ridersOnTheRoad(corridor, input, drawnRider(input), line);
}

/**
 * The line a frame's riders are eased off for sharp bends on — #1998
 * (`bend-easing.ts`) — or none.
 *
 * ⚠️ **None in a group ride, a Delivery round or a lap race**, where the drawn
 * place is the place the game's own events meet the rider: a round's obstacles
 * meet them at their odometer and a crash is drawn as one (#1853), a race draws
 * its racers at their race positions (ADR 0060 D-3.3), and a group's bots are
 * drawn as a race's are (`group-ride/ride-group.ts` §`groupRideDrawing`). Eased there, a crash would
 * be drawn metres short of what it hit. None with the line switched off, the
 * browser gate's control, which draws the riders as they were before #499,
 * and none when {@link SceneInput.uneased} asks for the riders as they were
 * before #1998.
 */
function easingLine(input: SceneInput): DrawnLine | undefined {
  if (input.centreline === true || input.uneased === true) return undefined;
  if (input.steeredLateral !== undefined || input.raceBots !== undefined) return undefined;
  return input.drawnPath ?? drawnLine(input.profile);
}

/**
 * The path the riders are drawn along and the camera follows — #2422
 * (`drawn-line.ts`) — wherever they are eased, and none where they are drawn
 * beside the road as before. @see easingLine
 */
export function drawnPathOf(input: SceneInput): DrawnLine | undefined {
  return easingLine(input);
}

/**
 * Where along the road {@link sceneFrame} draws the rider, and builds the
 * corridor and stands the chase camera — #1998. For a caller that places a
 * camera of its own on the frame's road (`demo/player.ts`, the demo's tour):
 * the odometer is NOT that place in a sharp bend, and a camera stood on it
 * there stands metres ahead of the rider it is following.
 */
export function drawnRiderDistance(input: SceneInput): number {
  return drawnRider(input).distance;
}

/**
 * Where, and how fast, the rider is drawn — their odometer (#323's blend of
 * the last two steps, when given) eased off for a sharp bend (#1998). One
 * function, because the corridor and the camera are built around this place
 * and the rider's marker is put at it: two would be a camera off its rider.
 */
function drawnRider(input: SceneInput): EasedPlace {
  const odometer: number = input.riderDistance ?? input.state.ride.distance;
  const speed: number = input.state.ride.speed;
  const easing = easingLine(input);
  return easing === undefined ? { distance: odometer, speed } : easedPlace(easing, odometer, speed);
}

/** A rider on the road, and how far across it they were drawn. */
/**
 * The height of a street's surface at `(x, z)`, as the side streets stand
 * — #3052's names are painted on it — or `undefined` off the drawn ground.
 * #4349: on `drawn`, this frame's ground, as `nearby-streets.ts`
 * §`layOnDrawnGround` lays the streets (`nearby-streets.ts`
 * §`drawnStreetGround`).
 */
function streetSurfaceAt(
  input: SceneInput,
  seed: number,
  drawn: TerrainMesh,
): (x: number, z: number) => number | undefined {
  const ground = drawnStreetGround(
    routeGround(input.profile, input.origin, seed, input.landClass ?? NO_LAND_CLASS),
    drawn,
  );
  return (x, z) => ground.about(x, z)?.(x, z);
}

/** A route ride's road as its street names are laid on it — #3261. @see RouteLabelRoad */
function routeLabelRoad(input: SceneInput, seed: number, drawn: RoadCorridor): RouteLabelRoad {
  const profile = input.profile;
  const land = input.landClass ?? NO_LAND_CLASS;
  return {
    drawn,
    heightAt: (metres) =>
      terrainHeightAt(profile, input.origin, seed, metres, 0, land) + NEARBY_STREET_LIFT_METRES,
    // The rider's distance is an odometer, so on a loop it is read round the lap.
    gap: (from, to) => {
      if (!profile.loop || !(profile.totalDistance > 0)) return Math.abs(to - from);
      const apart = Math.abs(to - from) % profile.totalDistance;
      return Math.min(apart, profile.totalDistance - apart);
    },
  };
}

export interface PlacedRider {
  readonly marker: RiderMarker;
  /** Metres across the road from the centreline, positive on the normal's side. */
  readonly lateral: number;
  /** Where along the route it is drawn, metres — #4363: what the scenery keeps clear of. */
  readonly along: number;
  /**
   * #4796: where a group ride's rider is drawn coming up to and going round a
   * turnaround, the way they face there, and how far their place is the
   * turn's (`group-turn.ts` §`GroupTurnPlace.share`); absent everywhere else.
   * What the chase camera pivots on. @see roundTheGroupTurn
   */
  readonly round?: {
    readonly x: number;
    readonly z: number;
    readonly headingX: number;
    readonly headingZ: number;
    readonly share: number;
  };
}

/** One rider before it is placed: who, how far, and how fast. */
interface Rider {
  readonly kind: RiderMarker['kind'];
  /** @see RiderMarker.who */
  readonly who?: RiderMarker['who'];
  readonly distance: number;
  /**
   * Its own odometer — #2427: where the room and the solo draft hold it, which
   * {@link distance} is eased from and the drawn order is kept to
   * (§`inOdometerOrder`).
   */
  readonly odometer: number;
  /**
   * How far it has ridden, in metres — #4944: {@link odometer} before it was
   * moved by whole laps onto the corridor or read from an open-world view's
   * own start, so that neither jumps the wheels. What they turn by is this
   * less the lag it is drawn by, `odometer − distance`: the road that has
   * passed under the bicycle as it is drawn.
   */
  readonly ridden: number;
  /** How fast it is DRAWN — eased for a bend, and above its own speed while it gives the lag back (#1998). */
  readonly speed: number;
  /**
   * How fast it is actually going — its own odometer's speed, never the drawn
   * one — #1999: what its position on the bicycle is chosen from. ⚠️ The
   * owner fed 55 km/h in and the marker said about 63: that was the drawn
   * speed giving back a bend's lag, `bend-easing.ts` §`GIVE_BACK_SHARE`'s
   * 15 % over the rider's own.
   */
  readonly ownSpeed: number;
  readonly crankAngle: number | undefined;
  /** Whether a reading turns this rider's cranks, before a bend parks them. @see RiderMarker.pedalling */
  readonly pedalling: boolean;
  /** The side of the line it moves to when level, where the kind's is not enough. @see LEVEL_LANES */
  readonly lane?: number | undefined;
  /** Where a Delivery round steered it, in place of the line — the rider's only. @see SceneInput.steeredLateral */
  readonly steered?: number | undefined;
  /**
   * How fast it is drawn moving across the road while steered — the rider's —
   * or while a lap race's pack moves it — a race bot's (#2544).
   * @see SceneInput.steeredSway @see RaceBotInput.swayMetresPerSecond
   */
  readonly sway?: number | undefined;
  /** How fast that is changing — the rider's only. @see SceneInput.steeredSwayRate */
  readonly swayRate?: number | undefined;
  /** A remote rider's name on the road. @see RiderMarker.label */
  readonly label?: string | undefined;
  /** @see RiderMarker.followed */
  readonly followed?: boolean | undefined;
  /** @see RiderMarker.body */
  readonly body?: RiderBody | undefined;
  /** @see RiderMarker.skin */
  readonly skin?: number | undefined;
  /** A lap-race bot's lane, across the road, in place of the line. @see RaceBotInput.lateralMetres */
  readonly laned?: number | undefined;
  /** @see RaceBotInput.laidOut */
  readonly laidOut?: boolean | undefined;
  /** @see RiderMarker.hit */
  readonly hit?: RaceHitLook | undefined;
  /** The cadence turning its cranks, the rider's only. @see RidingInputs.cadence */
  readonly cadence?: number | undefined;
  /** Its live power, the rider's and the pacer's. @see RidingInputs.power */
  readonly power?: number | undefined;
  /** The grade under it, where the caller has one; otherwise the route's at its distance. */
  readonly grade?: number | undefined;
}

/**
 * The rider, and whichever of the bot and the ghost are in play — on their
 * line, leaning at their own speeds, and never drawn inside each other (#499).
 * The rider is always first.
 */
function ridersOnTheRoad(
  corridor: RoadCorridor,
  input: SceneInput,
  drawn: EasedPlace,
  line: RacingLine | undefined,
): readonly PlacedRider[] {
  // #1998: every rider is eased by the one rule the rider is, from their own
  // odometer and speed, so a pacer or a ghost level with the rider AND AT THEIR
  // SPEED is drawn level with them. #2427: at different speeds their lags
  // differ, and the drawn order is then kept to the odometers' by
  // `inOdometerOrder` below. Each one's cranks still turn from their own odometer.
  const easing = easingLine(input);
  const ease = (distance: number, speed: number): EasedPlace =>
    easing === undefined ? { distance, speed } : easedPlace(easing, distance, speed);
  // ⚠️ **The rider's crank angle is the only one that comes from outside this
  // file — #349, #368.** It is the integral of a cadence *reading*, which needs
  // a clock and the sensors, and `GameView` is where both are. The other two
  // are derived from their own odometers, which this file already has, because
  // a simulated rider has no cadence to read.
  // #4944: what an open-world view's own distances leave off the ride's.
  const startsAt = input.profileStartsAt ?? 0;
  const riders: Rider[] = [
    {
      kind: 'rider',
      distance: drawn.distance,
      odometer: input.riderDistance ?? input.state.ride.distance,
      ridden: startsAt + (input.riderDistance ?? input.state.ride.distance),
      speed: drawn.speed,
      ownSpeed: input.state.ride.speed,
      crankAngle: input.crankAngle,
      pedalling: input.pedalling === true,
      steered: input.steeredLateral,
      sway: input.steeredSway,
      swayRate: input.steeredSwayRate,
      hit: input.riderHit,
      // #1999: what the rider's drawn position is chosen from.
      cadence: input.cadence,
      power: input.state.input.live ? input.state.input.power : undefined,
      grade: input.state.grade,
      body: input.riderBody,
    },
  ];
  const bot = input.state.bot;
  if (input.botDistance !== undefined) {
    // The bot's own simulated speed, from the same step as its odometer.
    const place = ease(input.botDistance, bot?.state.speed ?? 0);
    riders.push({
      kind: 'bot',
      distance: place.distance,
      odometer: input.botDistance,
      ridden: startsAt + input.botDistance,
      speed: place.speed,
      ownSpeed: bot?.state.speed ?? 0,
      crankAngle: pedalling(input.botDistance),
      // #625: a simulated rider pedals while it moves — its cranks turn from
      // its odometer, so a stopped one's are still.
      pedalling: (bot?.state.speed ?? 0) > 0,
      // #1999: the pacer's simulated power and grade; it has no cadence.
      power: bot?.power,
      grade: bot?.grade,
      body: input.botBody,
    });
  }
  if (input.ghost !== undefined) {
    // ⚠️ The ghost is placed at where it had ridden **at this point in the
    // race**, which is what makes it a race rather than a replay running beside
    // you. After it finishes it stays at its finishing distance rather than
    // disappearing — a rider who beat it wants to see it behind them.
    //
    // ⚠️ **`ghostClock`, never `state.elapsed` — #254.** The two differ by
    // exactly the time a backgrounded phone stalled for, and reading the wall
    // clock here handed the ghost five minutes of road while the rider and the
    // bot covered ten seconds of it. `simulation.ts` §`ghostClock` states the
    // rule beside the bound that creates the difference.
    const clock: number = ghostClock(input.state);
    const at = ghostDistanceAt(input.ghost, seconds(clock));
    const speed = ghostSpeed(input.ghost, clock);
    const place = ease(at, speed);
    riders.push({
      kind: 'ghost',
      distance: place.distance,
      odometer: at,
      ridden: at,
      speed: place.speed,
      ownSpeed: speed,
      crankAngle: pedalling(at),
      pedalling: speed > 0,
      // #2839: the ghost is the rider's own earlier ride, so it is their body.
      body: input.riderBody,
    });
  }
  // #783: every other real rider in the room's drawn set — but only those on
  // the corridor this frame built. `markerAt` clamps a rider beyond it to its
  // far end, which is right for ONE pacer "somewhere up there" and would stack
  // a room's worth of riders on one spot on the horizon.
  const { centre } = riddenRoad(corridor);
  const first = centre[0];
  const last = centre[centre.length - 1];
  for (const remote of input.remoteRiders ?? []) {
    if (first === undefined || last === undefined) break;
    // #2529: on the lap of the corridor they stand on, as a race's bots are
    // (#2516), so a rider a lap down or a lap up is drawn where they are on
    // the road. Ordered by it too (#2427), for the bots' reason.
    const odometer = onTheCorridorsLap(input.profile, remote.distanceMetres, first.along);
    // #1998: on the corridor by where they are DRAWN, which is where `markerAt` puts them.
    // The drawn place is never ahead of the odometer, so a rider whose odometer
    // is behind the corridor is behind it drawn too: skipped before the easing,
    // which is the cost of a frame in a crowded room.
    if (odometer < first.along) continue;
    const place = ease(odometer, remote.speedMetresPerSecond);
    // #2427: whether it is on the corridor is decided where it is drawn IN
    // ORDER, below, which may be a little further back or on than `place`.
    riders.push({
      kind: 'remote',
      who: remote.riderId,
      distance: place.distance,
      odometer,
      ridden: remote.distanceMetres,
      speed: place.speed,
      ownSpeed: remote.speedMetresPerSecond,
      // ⚠️ From their own odometer at a fixed gear, never an invented rate: a
      // frame carries no cadence (`@onyourleft/protocol` §`FrameRider`), and
      // `bicycle.ts` §`simulatedCrankAngle` is the rule for a rider with none.
      crankAngle: pedalling(remote.distanceMetres),
      pedalling: remote.speedMetresPerSecond > 0,
      lane: remote.riderId % 2 === 0 ? -1 : 1,
      label: remote.label,
      followed: remote.followed,
      body: remote.body,
    });
  }
  // #1902: a lap race's bots, on the corridor this frame built, for the
  // remote riders' reason. #2516: each on the lap of the corridor it stands
  // on, so a bot a lap down or a lap up is drawn where it is on the road.
  for (const bot of input.raceBots ?? []) {
    if (first === undefined || last === undefined) break;
    const distance = onTheCorridorsLap(input.profile, bot.distanceMetres, first.along);
    if (distance < first.along || distance > last.along) continue;
    riders.push({
      kind: 'bot',
      who: bot.id,
      distance,
      // #2427 orders the drawn riders by odometer: the one on the corridor's
      // lap (#2516), so a lapped bot is ordered where it is drawn, not a lap off.
      odometer: distance,
      ridden: bot.distanceMetres,
      speed: bot.speedMetresPerSecond,
      ownSpeed: bot.speedMetresPerSecond,
      crankAngle: pedalling(bot.distanceMetres),
      pedalling: bot.speedMetresPerSecond > 0,
      laned: bot.lateralMetres,
      // #2544: how fast the pack's layout is moving it across, which turns and leans it.
      sway: bot.swayMetresPerSecond,
      laidOut: bot.laidOut,
      hit: bot.hit,
      body: bot.body,
      skin: bot.skin,
    });
  }
  // #625: the ride's own clock, which a held or paused ride holds — never a
  // wall clock. @see RiderMarker.rideSeconds
  const rideClock: number = ghostClock(input.state);
  // #2427: eased, the drawn order is the odometers' order; and a room's rider
  // is on the corridor where it is drawn in that order (#1998's rule).
  const ordered = (easing === undefined ? riders : inOdometerOrder(riders, easing)).filter(
    (rider) =>
      rider.kind !== 'remote' ||
      first === undefined ||
      last === undefined ||
      (rider.distance >= first.along && rider.distance <= last.along),
  );
  return ordered.map((rider) => {
    const laned = line === undefined ? STRAIGHT_DOWN_THE_MIDDLE : lateralOf(rider, ordered, line);
    // #4796: a group ride's rider coming up to a turnaround is moved across
    // the road to where the turn has their lane, and turned into the move.
    const round =
      line === undefined ? undefined : groupTurnOf(input, corridor, rider, laned.metres);
    const across =
      round === undefined
        ? laned
        : {
            metres: laned.metres + (round.lateral - laned.metres) * round.share,
            rate: laned.rate + (round.lateral - laned.metres) * round.shareRate,
          };
    const lateral = across.metres;
    // The COMBINED lean the physics asks for, split into the bicycle's and the
    // body's — #546. @see RiderMarker.lean
    // #2456: and a steered rider's lean into a lane change, on top of the bend's.
    const roadBend = line === undefined ? 0 : leanAt(line, rider.distance, rider.speed);
    // #4796: round a turnaround, a group ride's rider leans as the arc they
    // are drawn on asks, not as a line with no radius at its one point does.
    const bend = round === undefined ? roadBend : roadBend + (round.lean - roadBend) * round.share;
    const ridden = bicycleRoll(line === undefined ? 0 : withSteeringLean(rider, bend));
    // #2454: the rider's own crash in a Delivery round, drawn as a fall and a
    // getting back up, on top of the lean the ride asks for.
    const crash = rider.kind === 'rider' ? input.riderCrash : undefined;
    // The bicycle lands with weight, where motion is not reduced. @see crashRebound
    const roll =
      crash === undefined
        ? ridden
        : crashedRoll(
            ridden,
            crash.share,
            crash.side,
            crash.seconds === undefined ? 0 : crashRebound(crash.seconds),
          );
    // #3022: how far the bicycle is held out of the ride — the roll's share,
    // and while a rider gets back on, the body's. @see crashHeldShare
    const held = crash === undefined ? 0 : crashHeldShare(crash.seconds, crash.share);
    // #2494: the bars turned by the steer the drawn path's turn asks for —
    // #2493: and let go of as the rider falls, straight on the ground and back
    // as they rise, as the stroke is.
    const steer = drawnSteer(rider, bend) * (1 - held);
    const onTheRoad = markerAt(corridor, rider.distance, rider.kind, across, roll, line, {
      // #625: the stroke's motion, faded out as a bend parks the cranks.
      pedalling: rider.pedalling ? pedallingShare(roll.bicycle) * (1 - held) : 0,
      rideSeconds: rideClock,
      riding: ridingOf(rider, input.profile),
    });
    const placed = round === undefined ? onTheRoad : drawnRound(onTheRoad, round);
    // Under a millionth of a radian is straight: `leanAt` leaves 10⁻¹⁹ on a straight.
    const steered = Math.abs(steer) < 1e-6 ? placed : { ...placed, steer };
    // #2493: and the body's own part of it, where motion is not reduced: the
    // clip at the crash's own time, and the body's own share of it, which is
    // not the roll's. @see crashBodyShare
    const marker =
      crash?.seconds === undefined
        ? steered
        : {
            ...steered,
            crash: {
              seconds: crash.seconds,
              side: crash.side,
              share: crashBodyShare(crash.seconds) ?? crash.share,
            },
          };
    // #546: in a bend tight enough for the inside pedal to strike, every
    // rider's cranks — the rider's own included, by the owner's ruling — are
    // DRAWN parked with the outside pedal down. @see drawnCrankAngle
    // #3022: and a crashed rider's stay parked until they are back on, though
    // the bicycle is already on its wheels: turned to parked by what of the
    // held share is not the roll's, which the lean above has already parked
    // them by. @see heldCrankAngle for why it is not a lean made from the share
    const crankAngle =
      crash === undefined
        ? drawnCrankAngle(rider.crankAngle, roll.bicycle)
        : heldCrankAngle(
            drawnCrankAngle(rider.crankAngle, roll.bicycle),
            crash.side,
            held > crash.share ? held : 0,
          );
    const rolled = {
      ...marker,
      // #4944: the wheels, by how far the bicycle has been drawn going.
      wheelAngle: wheelAngle(rider.ridden + (rider.distance - rider.odometer)),
      // #5003: which of the other riders this is, so each keeps the body it is drawn in.
      who: rider.who,
    };
    const turned = crankAngle === undefined ? rolled : { ...rolled, crankAngle };
    // #1902: a lap-race hit effect rides on the marker, so it is drawn where the rider is.
    const hit = rider.hit === undefined ? turned : { ...turned, hit: rider.hit };
    // #1971: a lap race's bot says so, apart from the one pacer, for the
    // realistic world's split. Only a race's bots are laned.
    const raced = rider.laned === undefined ? hit : { ...hit, racer: true as const };
    // #2839: which body, where one was given; absent draws the default.
    const bodied = rider.body === undefined ? raced : { ...raced, body: rider.body };
    // #3214: which skin tone, where one was given; absent draws the first.
    const cranked = rider.skin === undefined ? bodied : { ...bodied, skin: rider.skin };
    return {
      // #783: the name the room gave them, carried to the frame as words only.
      marker:
        rider.label === undefined
          ? cranked
          : {
              ...cranked,
              label: rider.label,
              ...(rider.followed === true ? { followed: true } : {}),
            },
      lateral,
      along: rider.distance,
      ...(round === undefined || !(round.share > 0)
        ? {}
        : {
            round: {
              x: placed.x,
              z: placed.z,
              headingX: placed.headingX,
              headingZ: placed.headingZ,
              share: round.share,
            },
          }),
    };
  });
}

/**
 * Where a group ride's rider is drawn going round a turnaround — #4796,
 * `group-turn.ts`: `undefined` for every other ride, for an open-world view
 * (`turnarounds.ts` §`turningPlaceTurns`), and further than
 * {@link GROUP_TURN_REACH_METRES} from one. Moved with the road where the
 * road was moved (@see movedBy), as a rider on a drawn path is — but not on
 * the arc, which is on the turning place, and that is never moved.
 *
 * ⚠️ **A group ride only.** A lap race and a Delivery round draw a rider
 * where the game's own events meet them (@see easingLine), and a rider moved
 * onto an arc would be hit by a van drawn beside them.
 */
function groupTurnOf(
  input: SceneInput,
  corridor: RoadCorridor,
  rider: Rider,
  lane: number,
): GroupTurnPlace | undefined {
  if (input.groupRide !== true) return undefined;
  const turns = turningPlaceTurns(input.profile, input.origin);
  if (turns.length === 0) return undefined;
  const near = turnaroundNear(input.profile, turns, rider.distance, GROUP_TURN_REACH_METRES);
  if (near === undefined) return undefined;
  const place = groupTurnPlace(near.turn, near.offset, lane, rider.speed);
  if (place === undefined) return undefined;
  const shift = movedBy(corridor, rider.distance);
  return shift === NOT_MOVED
    ? place
    : { ...place, x: place.x + shift.x * place.out, z: place.z + shift.z * place.out };
}

/**
 * `marker`, drawn on the road, moved {@link GroupTurnPlace.placed} of the way
 * to where the turn draws it, and turned as far towards the way it goes
 * there — #4796. The marker's own height: the road's at its odometer.
 */
function drawnRound(marker: RiderMarker, round: GroupTurnPlace): RiderMarker {
  const share = round.placed;
  if (!(share > 0)) return marker;
  const headingX = marker.headingX + (round.headingX - marker.headingX) * share;
  const headingZ = marker.headingZ + (round.headingZ - marker.headingZ) * share;
  const length = Math.hypot(headingX, headingZ);
  return {
    ...marker,
    x: marker.x + (round.x - marker.x) * share,
    z: marker.z + (round.z - marker.z) * share,
    headingX: length > 1e-6 ? headingX / length : round.headingX,
    headingZ: length > 1e-6 ? headingZ / length : round.headingZ,
  };
}

/**
 * A race bot's drawn odometer moved by whole laps onto the lap that starts at
 * `from`, the corridor's first point — #2516. On a loop a race position is an
 * odometer on the rider's road, so a bot a lap down (or up) is a lap of
 * odometer from the rider while it stands on the same stretch of road: with
 * no move it is never on the corridor, and the rider lapping the field rode
 * up to an empty road. On a loop longer than the corridor a bot stands on it
 * once at most; on a shorter one it is drawn once, at its first place on it.
 * #2529: a room's riders are moved by the same rule, for the same reason.
 *
 * Its cranks still turn from its own odometer (`ridersOnTheRoad`), so a move
 * by a lap never jumps them. Unmoved on a road that is not a loop, and when
 * already on that lap, so the number is the one it was handed.
 */
function onTheCorridorsLap(profile: RouteProfile, distance: number, from: number): number {
  const lap: number = profile.totalDistance;
  if (!profile.loop || !(lap > 0) || !Number.isFinite(distance)) return distance;
  const laps = Math.floor((distance - from) / lap);
  return laps === 0 ? distance : distance - laps * lap;
}

/**
 * The least share of their odometer gap two riders are drawn apart by where
 * keeping their drawn order holds one of them — #2427: **a quarter**. Chosen,
 * and stated as a choice: more than nought, so a rider behind is drawn behind
 * (ADR 0038 D-3.4) and not level; small enough that riders at one speed are
 * never held by it: their drawn gap is at least 0.499 of their odometer gap on
 * a 10 m hairpin and 0.559 on a 120° corner drawn at one sample, at 20 to
 * 50 km/h and gaps to 30 m (measured for #2427); and a quarter of the draft's 30 m
 * reach (7.5 m) is still three bicycle lengths. ⚠️ With the lag bounded at
 * `MAX_LAG_METRES` (30 m) the drawn gap is never less than the odometer gap
 * less 30 m, so this holds nobody more than 40 m (30 / 0.75) from another.
 */
export const DRAWN_ORDER_SHARE = 0.25;

/**
 * The odometer gap past which a rider's drawn place is its own easing's and
 * nothing else — #2427: `MAX_LAG_METRES / (1 - DRAWN_ORDER_SHARE)`, 40 m. At
 * that gap the least drawn gap the order asks for (the share of the gap) is
 * what the bounded lags leave anyway.
 */
const ORDER_REACH_METRES = MAX_LAG_METRES / (1 - DRAWN_ORDER_SHARE);

/**
 * The riders of one eased frame, each drawn in its odometer's order — #2427.
 *
 * Each rider is eased by its own odometer and speed (`bend-easing.ts`), and
 * the lag grows with the speed, so through a bend a rider a few metres ahead
 * and faster can lag the one behind by more than the gap between them: drawn
 * BEHIND the rider whose draft they give, which ADR 0038 D-3.4's *"a rider
 * drawn behind another is behind them"* forbids. So, from the rider out:
 *
 * - **The rider is never moved.** The corridor and the chase camera are built
 *   round the rider's eased place (`drawnRider`), and a lone rider is exactly
 *   as before.
 * - **Each other rider**, nearest the rider first, takes on the lag of the one
 *   before it (the rider's, for the first) by a weight of 1 level with it,
 *   fading to 0 at {@link ORDER_REACH_METRES}; the lag it is drawn by is the
 *   blend of that and its own. With the lags at most `MAX_LAG_METRES` apart
 *   that leaves each at least {@link DRAWN_ORDER_SHARE} of its odometer gap
 *   ahead of (or behind) the one before it. Not a `min`/`max` with its own
 *   easing: that switches from one rider's lag to the other's at the instant
 *   their odometers cross, a 30 m jump in one frame.
 *
 * A rider is drawn no faster than its own drawn speed or the
 * steady-turn speed where it is drawn (`bend-easing.ts` §`steadyTurnSpeed`),
 * so it never leans past the easing's 25° (without that, held deeper into a
 * bend than its own easing put it, it leant 27.5° in `drawn-order.test.ts`).
 * Its place is continuous in every odometer, overtakes included, because the
 * blend's weight is, and so is the lean, which is read off that place and the
 * speed capped there. Draws only: no
 * odometer, no `k` and no trainer write reads this.
 */
function inOdometerOrder(riders: readonly Rider[], line: RacingLine): readonly Rider[] {
  const [anchor] = riders;
  if (anchor === undefined || riders.length < 2) return riders;
  const kept = [...riders];
  const others = kept.map((rider, index) => ({ rider, index })).slice(1);
  const ahead = others
    .filter((each) => each.rider.odometer >= anchor.odometer)
    .sort((one, other) => one.rider.odometer - other.rider.odometer);
  const behind = others
    .filter((each) => each.rider.odometer < anchor.odometer)
    .sort((one, other) => other.rider.odometer - one.rider.odometer);
  for (const run of [ahead, behind]) {
    let before: Rider = anchor;
    for (const { rider, index } of run) {
      const gap = Math.abs(rider.odometer - before.odometer);
      // The one before's lag, taken on by this rider by a weight of 1 level
      // with it, fading to 0 at ORDER_REACH_METRES: continuous in both
      // odometers, so no overtake jumps a place.
      const weight = Math.max(0, 1 - gap / ORDER_REACH_METRES);
      const lag =
        (1 - weight) * (rider.odometer - rider.distance) +
        weight * (before.odometer - before.distance);
      const distance = rider.odometer - lag;
      // Drawn no faster than the steady turn where it is drawn, so the lag it
      // took on never leans it past the easing's 25°.
      const placed: Rider = {
        ...rider,
        distance,
        speed: Math.min(rider.speed, steadyTurnSpeed(line, distance)),
      };
      kept[index] = placed;
      before = placed;
    }
  }
  return kept;
}

/**
 * What a rider is doing, for `posture.ts` — #1999: what it has of a cadence
 * and a power, the grade under it (the simulation's for the rider and the
 * pacer, the route's at its drawn distance for everyone else), and its own
 * speed — never the drawn one, which a bend eases and its exit hurries.
 */
function ridingOf(rider: Rider, profile: RouteProfile): RidingInputs {
  return {
    cadence: rider.cadence,
    power: rider.power,
    // #2516: wrapped first, as `gradeAt` wraps it anyway, so a negative drawn
    // distance on a loop never throws out of the frame (`metres` refuses one).
    // `lapRaceDrawing` holds its bots at nought or more since #2544, so a race
    // no longer hands one in; this keeps the frame safe for any that does.
    grade: rider.grade ?? gradeAt(profile, metres(distanceOnRoute(profile, rider.distance))),
    speed: rider.ownSpeed,
  };
}

/**
 * How level two riders are: 1 within a bicycle's length of each other, 0 at
 * {@link LEVEL_FADE_METRES} beyond it, and eased between.
 */
function levelness(one: Rider, other: Rider): number {
  const gap = Math.abs(other.distance - one.distance);
  return Math.min(
    1,
    Math.max(0, (BICYCLE_LENGTH_METRES + LEVEL_FADE_METRES - gap) / LEVEL_FADE_METRES),
  );
}

/**
 * How far across the road one rider is drawn: the line, eased toward
 * {@link LEVEL_LANES} by how level they are with the nearest other rider.
 *
 * `line·(1 − g·w) + lane·side·w`, where `w` is {@link levelness} with the
 * nearest other rider and `g` is {@link LINE_GIVEN_UP}. At `w = 1` that is at
 * most `2.9·0.69 + 1.2 = 3.2 m` from the centre, which is
 * {@link DRAWN_LIMIT_METRES}.
 *
 * A rider a Delivery round steered (#1820) is drawn in its steered place
 * exactly and gives up nothing, because that is the place the obstacles meet
 * it (`delivery/ride-round.ts`), so a crash is drawn as one (#1853). The others
 * make the room instead: each is eased, by its levelness with the steered
 * rider, toward a place at least {@link SIDE_BY_SIDE_METRES} from them on its
 * own side of them — the bot to the negative side, the ghost to the positive.
 * Within a bicycle's length, where the levelness is 1, it is there, so nobody
 * is drawn inside the rider; beyond, the bicycles are a length apart along the
 * road, #499's own rule — ahead of the rider. BEHIND them it is held there
 * until its front wheel is behind the camera's eye ({@link heldBehind}, #1863),
 * because nearer it is between the camera and the rider: let go at #499's fade,
 * it was drawn large in the foreground and swept across it to its own line.
 * Nobody jumps across the rider as they steer, because a side never changes
 * and every term is continuous. A lane is at most 1.75 m from the centre, so
 * that place is at most `1.75 + 1.2 = 2.95 m` out, inside
 * {@link DRAWN_LIMIT_METRES}.
 */
function lateralOf(rider: Rider, riders: readonly Rider[], line: RacingLine): Across {
  // #2456: a steered rider's place moves across the road as fast as it is
  // drawn swaying, so its bicycle turns into a lane change rather than sliding.
  if (rider.steered !== undefined) {
    return { metres: rider.steered, rate: laneChangeRate(rider.sway ?? 0, rider.speed) };
  }
  if (rider.laned !== undefined) {
    // #2544: a laned bot moving across the pack turns into the move; #2665: at
    // its own speed, so its heading follows the path it rides.
    return {
      metres: rider.laidOut === true ? rider.laned : lanedLateral(rider, rider.laned, riders, line),
      rate: laneChangeRate(rider.sway ?? 0, rider.speed, BOT_TURN_SPEED_FLOOR),
    };
  }
  let level = 0;
  for (const other of riders) {
    if (other === rider) continue;
    level = Math.max(level, levelness(rider, other));
  }
  const side = rider.lane ?? LEVEL_LANES[rider.kind];
  const kept = 1 - LINE_GIVEN_UP * level;
  const drawn = lineOffsetAt(line, rider.distance) * kept + side * SIDE_BY_SIDE_METRES * level;
  // #1995: the share of the line this rider keeps moves at that share of the
  // line's own rate.
  const drawnRate = lineSlopeAt(line, rider.distance) * kept;
  const steered = riders.find((other) => other.steered !== undefined);
  if (steered?.steered === undefined) return { metres: drawn, rate: drawnRate };
  const clear = steered.steered + side * SIDE_BY_SIDE_METRES;
  const aside = side < 0 ? Math.min(drawn, clear) : Math.max(drawn, clear);
  const held = Math.max(levelness(rider, steered), heldBehind(rider, steered));
  // A place held clear of the steered rider is theirs, and does not move as
  // this one rides on.
  const asideRate = aside === drawn ? drawnRate : 0;
  return {
    metres: drawn + (aside - drawn) * held,
    rate: drawnRate + (asideRate - drawnRate) * held,
  };
}

/**
 * `bend`, the combined lean a bend asks of `rider`, with what a steered
 * rider's lane change adds to it — #2456,
 * `lane-change-lean.ts` §`laneChangeLean` — held with the bend's inside
 * `racing-line.ts` §`MAXIMUM_LEAN_RADIANS`'s reach, so the two together never
 * lean past the tyres' grip. The bend's alone for every rider nobody steered.
 */
function withSteeringLean(rider: Rider, bend: number): number {
  // #2544: and a lap-race bot moving across the pack, as a steered rider does.
  if ((rider.steered === undefined && rider.laned === undefined) || rider.sway === undefined) {
    return bend;
  }
  const lean = bend + laneChangeLean(rider.sway, rider.speed);
  return Math.max(-MAXIMUM_LEAN_RADIANS, Math.min(MAXIMUM_LEAN_RADIANS, lean));
}

/**
 * The steer a rider's bars are drawn turned by, in radians, positive to the
 * right — #2494: `bicycle.ts` §`steerAngle` of the rate the drawn bicycle is
 * turning at, at the rider's own speed:
 *
 * - **through a bend**, the turn that holds `bend`, its combined lean
 *   (`racing-line.ts` §`leanAt`): `tan φ = v · ω / g`, so `ω = g tan φ / v`
 *   — a degree or two through an ordinary bend;
 * - **into a lane change**, a steered rider's, the rate its drawn heading
 *   turns at: the heading is `facingTurn(atan(laneChangeRate(sway, v)))`
 *   (#2456), so by the chain rule it turns at `facingTurn′ · (dsway/dt ÷ V) ÷
 *   (1 + rate²)`, with `V` the speed `laneChangeRate` divides by — about
 *   2.2 rad/s while the sway builds, nought while it holds, and back the
 *   other way as it settles, which is a bicycle steering into a move and out.
 *
 * Nought at a standstill. A drawing only.
 */
function drawnSteer(rider: Rider, bend: number): number {
  const speed = rider.speed;
  if (!(speed > 0)) return 0;
  let yawRate = (STANDARD_GRAVITY_METRES_PER_SECOND_SQUARED * Math.tan(bend)) / speed;
  if (rider.steered !== undefined && rider.sway !== undefined && rider.swayRate !== undefined) {
    const drawnSpeed = Math.max(speed, LANE_CHANGE_TURN_SPEED_FLOOR);
    const rate = laneChangeRate(rider.sway, speed);
    const saturation = 1 / Math.cosh(Math.atan(rate) / FACING_TURN_LIMIT_RADIANS);
    yawRate += (saturation * saturation * (rider.swayRate / drawnSpeed)) / (1 + rate * rate);
  }
  return steerAngle(yawRate, speed);
}

/**
 * Where a rider is drawn across the road, and how fast that place moves —
 * #1995. @see lateralOf
 */
interface Across {
  /** Metres from the centreline, positive on the road's normal side. */
  readonly metres: number;
  /**
   * Metres sideways per metre ridden, the same sign: the line's own rate
   * ({@link lineSlopeAt}) for a rider on it, scaled by the share of it they
   * keep. Nought for a lap race's laned bot, whose place is not the line's.
   * A steered rider's (#2456) is its drawn sway over its speed,
   * `lane-change-lean.ts` §`laneChangeRate`: nought in a lane, toward the
   * move in a lane change.
   */
  readonly rate: number;
}

/** Every rider's place with the line switched off: on the centreline, not moving across it. */
const STRAIGHT_DOWN_THE_MIDDLE: Across = { metres: 0, rate: 0 };

/**
 * Where a lap-race bot is drawn across the road — #1902: in its lane
 * (`laned`), and moved aside only to make room for the rider, by
 * {@link lateralOf}'s rule for a steered rider: eased by levelness, and held
 * aside while just behind them ({@link heldBehind}), to the side of the rider
 * its LANE is on: a lane right of the centre is the positive side, any other the
 * negative, wherever the rider is, so a bot level with the rider never jumps
 * across them as they steer (the side is the lane's, not a comparison with the
 * rider's continuous place). A bot in the rider's own place goes outward from
 * it, not toward the centre. Never past {@link DRAWN_LIMIT_METRES}: a lane is at most 1.75 m out and the
 * rider at most {@link LINE_LIMIT_METRES}, and the bot is only ever moved
 * away from the rider toward its own side of them, which is at most
 * `1.75 + 1.2 = 2.95 m` out.
 *
 * ⚠️ Two bots level in ONE lane are drawn in one place: a lane is a race's
 * state (ADR 0060 D-6), and where they are drawn is where an item meets them.
 */
function lanedLateral(
  rider: Rider,
  laned: number,
  riders: readonly Rider[],
  line: RacingLine,
): number {
  const own = riders[0] as Rider;
  const ownLateral = lateralOf(own, riders, line).metres;
  const side = laned > 0 ? 1 : -1;
  const clear = ownLateral + side * SIDE_BY_SIDE_METRES;
  const aside = side < 0 ? Math.min(laned, clear) : Math.max(laned, clear);
  return laned + (aside - laned) * Math.max(levelness(rider, own), heldBehind(rider, own));
}

/**
 * How much of its place aside a rider behind a steered one keeps — #1863: 1 from
 * level with them back to {@link HELD_BEHIND_METRES}, 0 at
 * {@link LEVEL_FADE_METRES} beyond, eased between, and 0 for a rider ahead.
 */
function heldBehind(rider: Rider, steered: Rider): number {
  const behind = steered.distance - rider.distance;
  if (behind <= 0) return 0;
  return Math.min(
    1,
    Math.max(0, (HELD_BEHIND_METRES + LEVEL_FADE_METRES - behind) / LEVEL_FADE_METRES),
  );
}

/**
 * How fast the ghost was going at this point of its attempt, in metres a
 * second: the replayed distance across a second either side. #499 asks for
 * exactly this — a recording carries distance against time, and the lean needs
 * a speed; a replay is not re-simulated (`packages/domain/src/ghost/replay.ts`).
 * At the attempt's start and finish the window is one-sided, and at rest it is
 * nought, which is no lean.
 */
function ghostSpeed(ghost: GhostTrack, clock: number): number {
  const before = Math.max(0, clock - GHOST_SPEED_HALF_WINDOW_SECONDS);
  const after = clock + GHOST_SPEED_HALF_WINDOW_SECONDS;
  const covered =
    (ghostDistanceAt(ghost, seconds(after)) as number) -
    (ghostDistanceAt(ghost, seconds(before)) as number);
  return after > before ? Math.max(0, covered / (after - before)) : 0;
}

/**
 * A simulated rider's crank angle, from its own odometer — #368. A named
 * wrapper for `bicycle.ts` §`simulatedCrankAngle`, which is where the fixed
 * gear, and no invented rate, is argued.
 *
 * ⚠️ **Handed the rider's unwrapped distance, never where its marker ends up.**
 * {@link markerAt} clamps a bot or a ghost far up the road to the corridor's
 * far end, and since #499 moves it across the road too; cranks taken from the
 * drawn place would freeze while the rider it belongs to kept riding, which is
 * a claim that a bot beyond the horizon has stopped pedalling. Until #499 this
 * took the marker and returned it with its cranks set; it takes the distance
 * alone now, so the clamped position is not even in reach.
 */
function pedalling(atDistance: number): number {
  return simulatedCrankAngle(atDistance);
}

/** Half the window {@link ghostSpeed} differences the replay over: half a second. */
const GHOST_SPEED_HALF_WINDOW_SECONDS = 0.5;

/**
 * Which way a rider faces at `atDistance` — #1995, #2017: the road's own
 * direction under its bicycle, turned by {@link facingTurn} of the angle its
 * place across the road moves at off that direction.
 *
 * The road's direction is the centreline's chord from half of
 * {@link BICYCLE_LENGTH_METRES} behind `atDistance` to half of it ahead — where
 * the rear and front wheels are along the road. The angle is `atan(rate)`: the
 * rear wheel to the front moves `rate` across the road per metre along it
 * (`racing-line.ts` §`lineSlopeAt`, the line's chord over the same bicycle).
 *
 * ⚠️ **The chord is continuous in distance, and the corridor segment's heading
 * is not.** The corridor is rebuilt around the rider every frame
 * (`terrain.ts` §`roadCorridor`), and a segment's heading turns by a whole
 * segment's worth at each of its points — 14° in a radius-8 hairpin. The rider
 * sits on a point by construction and never crosses one, but a bot or a ghost a
 * metre or more away does. Until #2017 the hold was taken off that heading, so
 * near the hold, where the hold's own turn no longer cancels the step, such a
 * marker turned by up to 7° in a single 2 cm step. A chord between two places
 * interpolated along the corridor slides past a point without a step.
 *
 * ⚠️ One normal for both wheels, the chord's — #2001's review left open whether
 * each wheel should sit on its own segment's normal. Only where a corridor
 * point falls between the wheels do the two differ, and there a per-segment
 * normal is exactly what steps.
 *
 * Where the chord has no length — a one-point corridor, or both wheels clamped
 * past its far end — it is `fallback`, the segment's heading, unturned.
 */
function facingAt(
  { rear, front }: WheelsOnRoad,
  across: Across,
  fallback: { readonly headingX: number; readonly headingZ: number },
): { readonly headingX: number; readonly headingZ: number } {
  const dx = front.x - rear.x;
  const dz = front.z - rear.z;
  const chord = Math.hypot(dx, dz);
  if (chord < 1e-9) return fallback;
  const roadX = dx / chord;
  const roadZ = dz / chord;
  // ⚠️ The turn is positive toward the road's normal `(−headingZ, headingX)`,
  // the side `across.metres` and `across.rate` count positive on.
  const turn = facingTurn(Math.atan(across.rate));
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  return { headingX: roadX * cos - roadZ * sin, headingZ: roadZ * cos + roadX * sin };
}

/** Where the road is under a bicycle's two wheels, and how far apart along it those are. */
interface WheelsOnRoad {
  readonly rear: CorridorPlacement;
  readonly front: CorridorPlacement;
  /** Metres ridden from one to the other: a bicycle's length, and less at the corridor's ends. */
  readonly apart: number;
}

function wheelsOnRoad(corridor: RoadCorridor, atDistance: number): WheelsOnRoad {
  const rear = clampedTo(corridor, atDistance - BICYCLE_LENGTH_METRES / 2);
  const front = clampedTo(corridor, atDistance + BICYCLE_LENGTH_METRES / 2);
  return {
    rear: placeOnCorridor(corridor, rear),
    front: placeOnCorridor(corridor, front),
    apart: front - rear,
  };
}

/**
 * How much the drawn road rises for each metre ridden under a bicycle — #5026:
 * between the places {@link facingAt} faces it by, so it slides past a corridor
 * point with no step either. ⚠️ Over the metres RIDDEN between them, and not
 * the straight line, which a tight bend all but closes: that read a steady
 * 10 % as 50 in a hairpin of 2 m. Nought past the corridor's end and on a
 * one-point corridor. @see RiderMarker.roadRise
 */
function roadRiseAt({ rear, front, apart }: WheelsOnRoad): number {
  return apart < 1e-9 ? 0 : (front.y - rear.y) / apart;
}

/**
 * A marker on the road at a distance.
 *
 * ⚠️ Clamped to the corridor rather than extrapolated. A bot or ghost far enough
 * ahead to be outside the built corridor is drawn at its far end rather than
 * floating in space beyond it — the rider learns "it is somewhere up there",
 * which is true, and the exact gap is the HUD's job (#94) and is a number rather
 * than a position.
 */
function markerAt(
  corridor: RoadCorridor,
  atDistance: number,
  kind: RiderMarker['kind'],
  across: Across,
  roll: RiderRoll,
  line: RacingLine | undefined,
  motion: Pick<RiderMarker, 'pedalling' | 'rideSeconds' | 'riding'>,
): RiderMarker {
  const at = placeOnCorridor(corridor, atDistance);
  if (line !== undefined && isDrawnLine(line)) {
    // #2422: ON the drawn path, facing along it, and moved off it only by
    // what keeps level riders apart (@see lateralOf), along the path's own
    // normal. The rider alone is exactly on it.
    // Clamped to the corridor, as `placeOnCorridor` clamps: a bot far up the
    // road is drawn at its far end, "somewhere up there".
    const on = drawnLineAt(line, clampedTo(corridor, atDistance));
    const aside = across.metres - lineOffsetAt(line, atDistance);
    const facing = turnedBy(on, facingTurn(Math.atan(across.rate - lineSlopeAt(line, atDistance))));
    // #3061's review: moved with the road where the road was moved, so a bot
    // already round a turnaround is drawn on the road laid along the rider's
    // pass, not on its own pass's place beside it.
    const shift = movedBy(corridor, atDistance);
    const x = on.x - on.headingZ * aside + shift.x;
    const z = on.z + on.headingX * aside + shift.z;
    return {
      kind,
      x,
      // #2422's review: at the road's height WHERE it is drawn. The pacing
      // puts it a few metres along the road from its odometer in a corner,
      // and read at the odometer it floated 0.3 m over a climbing junction.
      y: drawnHeight(corridor, line, atDistance, { x, z }),
      z,
      headingX: facing.headingX,
      headingZ: facing.headingZ,
      roadRise: roadRiseAt(wheelsOnRoad(corridor, atDistance)),
      lean: roll.bicycle,
      bodyLean: roll.body,
      pedalling: motion.pedalling,
      rideSeconds: motion.rideSeconds,
      riding: motion.riding,
    };
  }
  // ⚠️ The road's heading at **this** marker's own distance, not the
  // camera's — #349. @see RiderMarker.headingX
  // ⚠️ And eased from each piece of road to the next for everybody but the
  // rider — #4992. The pieces slide with the rider, so a bot gaining on them or
  // losing ground goes from one to another: laid across the piece under it, it
  // jumped sideways at each, up to 0.34 m in a frame on a planner's corner.
  // ⚠️ The rider's is the camera's own (`chaseRider`). The eased one is the
  // same at the rider on every road but one that turns back at one point,
  // where it put them up to 1 m from where the camera has them.
  const road =
    kind === 'rider' ? headingAt(corridor, at.index) : roadHeadingAt(corridor, atDistance);
  const lateral = across.metres;
  // ⚠️ #1995: the marker FACES the way its bicycle points, from where its
  // rear wheel is to where its front wheel is, half a bicycle behind and
  // ahead on the road, each across the road by the line's chord rate
  // (`racing-line.ts` §`lineSlopeAt`) — not the road's heading, which slid a
  // rider crossing the road sideways. No step where the line reaches the
  // road's edge, and since #2017 none where a marker crosses a corridor
  // point: `facingAt` says why that needs the road's chord, not `road`.
  // ⚠️ But turned at most FACING_TURN_LIMIT_RADIANS off the road, by a smooth
  // saturation: where a hairpin's line swings across the road within a few
  // metres that direction is 40°+ off the road, and was drawn side-on to it
  // (#1995's review on the owner's course). A pure function of distance, so
  // frame-rate independent, and every rider's marker is placed here, bots
  // included.
  const wheels = wheelsOnRoad(corridor, atDistance);
  const facing = facingAt(wheels, across, road);
  // #499: across the road along its own normal, `(−headingZ, headingX)` —
  // the rider's right, on the screen and since #583 on the map (it was called
  // the left until then) — and at the road's
  // height, which is flat across its width (`ribbonNormals` says why).
  return {
    kind,
    x: at.x - road.headingZ * lateral,
    y: at.y,
    z: at.z + road.headingX * lateral,
    headingX: facing.headingX,
    headingZ: facing.headingZ,
    roadRise: roadRiseAt(wheels),
    lean: roll.bicycle,
    bodyLean: roll.body,
    pedalling: motion.pedalling,
    rideSeconds: motion.rideSeconds,
    riding: motion.riding,
  };
}

/**
 * How far from the drawn road's centreline the chase camera's eye stands
 * unheld on a drawn path, and how much further it may go, in metres: **2.0**
 * and **0.5** — #2422. @see eyeOnDrawnPath
 */
const EYE_HELD_FROM_METRES = 2;
const EYE_HELD_ROOM_METRES = 0.5;

/**
 * Where the chase camera's eye stands on a drawn path — #2422: the path's own
 * place at `atDistance`, which is the chase distance behind the rider, moved
 * in toward the centreline where the path is near the kerb, by a smooth
 * saturation `from + room · tanh((|offset| − from) / room)` beyond
 * {@link EYE_HELD_FROM_METRES}, so it is never more than 2.5 m out and has no
 * kink where it starts to be held. Before the start of a point-to-point route
 * — the first few metres of a ride — it stands straight back from the path's
 * first place, as it stood straight back from the rider before.
 *
 * ⚠️ **Why on the path, and why held.** Before #2422 the eye stood straight
 * back along the ROAD from the rider, and stepped sideways at every corridor
 * point the road turns at: through a jittered junction the camera turned at
 * its 90°/s cap (`drawn-line.test.ts`). On the path it turns with the rider.
 * But the line takes the rider to 2.9 m from the centre at a bend's apex, and
 * an eye there, 0.6 m from the edge of the carriageway, put a lamp post on the
 * pavement of a planner's bend inside a 6 : 1 frame's near plane
 * (`near-field-street.test.ts`). Wherever the line is nearer the centre than
 * 2 m — every straight, where it holds 1.75 m — the eye is exactly on the path.
 */
function eyeOnDrawnPath(path: DrawnLine, atDistance: number): DrawnPoint {
  const before = path.profile.loop ? 0 : Math.min(0, atDistance);
  const start = drawnLineAt(path, atDistance - before);
  const on = {
    ...start,
    x: start.x + start.headingX * before,
    z: start.z + start.headingZ * before,
  };
  const road = drawnRoadFrame(path.profile, corridorOrigin(path.profile), atDistance - before);
  if (road === undefined) return on;
  const offset = (on.x - road.x) * road.normalX + (on.z - road.z) * road.normalZ;
  const out = Math.abs(offset) - EYE_HELD_FROM_METRES;
  if (!(out > 0)) return on;
  const held =
    Math.sign(offset) *
    (EYE_HELD_FROM_METRES + EYE_HELD_ROOM_METRES * Math.tanh(out / EYE_HELD_ROOM_METRES));
  return {
    ...on,
    x: on.x + (held - offset) * road.normalX,
    z: on.z + (held - offset) * road.normalZ,
  };
}

/**
 * The road's height directly under a point drawn on `path` for drawn odometer
 * `atDistance` — #2422's review. From where along the road the path says it is
 * (@see drawnPlaceOf), the place is moved along the corridor by how far the
 * point is ahead of the corridor's point there, {@link HEIGHT_STEPS} times, so
 * the height is the corridor's at the point nearest it in plan: the pacing
 * moves a rider metres along the road within one profile sample at a corner,
 * which no table of samples follows closely enough.
 */
function drawnHeight(
  corridor: RoadCorridor,
  path: DrawnLine,
  atDistance: number,
  point: { readonly x: number; readonly z: number },
): number {
  const estimate = drawnPlaceOf(path, atDistance);
  let along = clampedTo(corridor, estimate);
  for (let step = 0; step < HEIGHT_STEPS; step += 1) {
    const here = placeOnCorridor(corridor, along);
    const road = headingAt(corridor, here.index);
    const moved = along + (point.x - here.x) * road.headingX + (point.z - here.z) * road.headingZ;
    // Never far from where the path says it is, so a sharp bend's other leg,
    // nearer in plan, is never the road read.
    along = clampedTo(
      corridor,
      Math.min(estimate + HEIGHT_REACH_METRES, Math.max(estimate - HEIGHT_REACH_METRES, moved)),
    );
  }
  return placeOnCorridor(corridor, along).y;
}

/** How many steps along the corridor {@link drawnHeight} takes: **4**. */
const HEIGHT_STEPS = 4;

/**
 * The most {@link drawnHeight} moves from the path's own place, in metres:
 * **4**. The pacing's shift between two samples is a few metres through a
 * corner, which a table of samples cannot follow closely enough, and more
 * than that is the other leg of a sharp bend.
 */
const HEIGHT_REACH_METRES = 4;

/** An odometer reading held inside the corridor's first and last points, as {@link placeOnCorridor} holds a place. */
function clampedTo(corridor: RoadCorridor, atDistance: number): number {
  const { centre } = riddenRoad(corridor);
  const first = centre[0];
  const last = centre[centre.length - 1];
  if (first === undefined || last === undefined) return atDistance;
  return Math.min(last.along, Math.max(first.along, atDistance));
}

/** A heading turned by `turn` radians toward its normal `(−headingZ, headingX)`. */
function turnedBy(
  heading: Pick<DrawnPoint, 'headingX' | 'headingZ'>,
  turn: number,
): { readonly headingX: number; readonly headingZ: number } {
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  return {
    headingX: heading.headingX * cos - heading.headingZ * sin,
    headingZ: heading.headingZ * cos + heading.headingX * sin,
  };
}

/** A position on the corridor, and the centreline point it follows. */
interface CorridorPlacement {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /**
   * The index of the point at or before it, for a caller that needs the road's
   * direction there. Never the last index, so `index + 1` is always a point.
   */
  readonly index: number;
}

/**
 * Where an odometer reading falls on the corridor, **between** its points.
 *
 * ⚠️ **Matched on `CorridorPoint.along`, which is unwrapped, and never on
 * `CorridorPoint.distance`, which is not — #253.** Every distance that reaches
 * this file is an odometer: the rider's from the simulation, the bot's from
 * `advanceBot`, the ghost's from a replay of recorded distance. `distance`
 * wraps into `[0, totalDistance]`, so on a loop every corridor point compared
 * smaller than an odometer past the wrap and the search returned the far end
 * for **every** rider — the bot and the rider drawn at one point from lap two
 * onward, which is the case the pacer exists for.
 *
 * The fix is on this side deliberately. Wrapping the odometer instead would
 * place the markers correctly and break the HUD gap in the same motion, because
 * `pacer/gap.ts` is right that a bot a lap ahead must read as a lap ahead.
 *
 * ⚠️ **It interpolates, where until #323 it returned the NEAREST point.** The
 * corridor samples the road about every ten metres, so a nearest-point lookup
 * quantised every marker to that grid: a bot that gained two metres gained
 * nothing on screen, and then jumped ten. The rider's own marker hid it — the
 * corridor is built *from* the rider's distance, so a point lands on the rider
 * by construction — and that is exactly why the bot and the ghost were the
 * riders that stepped. It is also what would have thrown away #323's other
 * half: a distance interpolated between two simulation steps is a centimetre
 * at a time, and the next function down was rounding it to ten metres.
 *
 * Clamped rather than extrapolated at both ends, which is what
 * {@link markerAt} promises and what keeps a bot far up the road on the road.
 *
 * On the points riders are laid on, whose indices {@link headingAt} takes —
 * #4989, `terrain.ts` §`riddenRoad`.
 */
function placeOnCorridor(corridor: RoadCorridor, atDistance: number): CorridorPlacement {
  return placeAlong(riddenRoad(corridor).centre, atDistance);
}

/**
 * How far the road at a distance was moved in plan from its own place, metres
 * — #3061's review: none unless {@link RoadCorridor.unmoved} is given, where
 * `terrain.ts` §`towardTheRidersPass` laid the far pass along the rider's.
 */
function movedBy(
  corridor: RoadCorridor,
  atDistance: number,
): { readonly x: number; readonly z: number } {
  const { centre, unmoved } = riddenRoad(corridor);
  if (unmoved === undefined) return NOT_MOVED;
  const drawn = placeAlong(centre, atDistance);
  const own = placeAlong(unmoved, atDistance);
  return { x: drawn.x - own.x, z: drawn.z - own.z };
}

const NOT_MOVED = { x: 0, z: 0 } as const;

/** {@link placeOnCorridor} on a list of corridor points. */
function placeAlong(centre: readonly CorridorPoint[], atDistance: number): CorridorPlacement {
  const last = centre.length - 1;
  if (last <= 0) {
    // A one-point corridor has nothing to interpolate along. `cameraPose`'s own
    // degenerate-heading case, and it must not divide by a zero span.
    const only = centre[0] as CorridorPoint;
    return { x: only.x, y: only.y, z: only.z, index: 0 };
  }
  let index = 0;
  for (let candidate = 0; candidate < last; candidate += 1) {
    if ((centre[candidate] as CorridorPoint).along > atDistance) {
      break;
    }
    index = candidate;
  }
  const from = centre[index] as CorridorPoint;
  const to = centre[index + 1] as CorridorPoint;
  const span = to.along - from.along;
  const fraction = span > 0 ? Math.min(1, Math.max(0, (atDistance - from.along) / span)) : 0;
  return {
    x: from.x + (to.x - from.x) * fraction,
    y: from.y + (to.y - from.y) * fraction,
    z: from.z + (to.z - from.z) * fraction,
    index,
  };
}

/**
 * Whether the ghost has already finished, for a HUD that wants to say so.
 *
 * ⚠️ Against {@link ghostClock} like every other ghost question (#254), so a
 * stalled ride cannot declare the attempt finished while its marker is still
 * halfway up the road.
 *
 * Its consumer is `game/ghost-outcome.ts`, and it did not have one until #259:
 * this function was exported, unit-tested and green while the HUD went on
 * quoting a gap against an attempt that had stopped. That header says why the
 * answer is latched there rather than read afresh here.
 */
export function ghostFinished(ghost: GhostTrack, state: GameState): boolean {
  return ghostHasFinished(ghost, ghostClock(state));
}
