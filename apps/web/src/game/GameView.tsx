// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The screen a rider actually reaches — #85's game, wired to a route.
 *
 * ⚠️ **This file exists because everything else in `game/` was unreachable
 * without it.** The simulation, the corridor, the quality ladder, the scene and
 * the HUD were all built, tested and green — and `three` did not appear in the
 * shipped bundle at all, because nothing in `shell/routes.ts` imported any of
 * it. A tree-shaken renderer passes every test it has and ships nothing, which
 * is a quieter version of the same failure `apps/mobile` would have had if the
 * renderer had gone there (§4h).
 *
 * ## What this component owns, and what it refuses to own
 *
 * It owns the **loop**: a `requestAnimationFrame` that advances the simulation
 * to the current instant and then draws. It does **not** own the simulation's
 * clock — `GameSimulation.advanceTo` takes wall-clock time and derives its own
 * step count, so a frame that arrives late or not at all cannot change where the
 * rider ends up. That separation is #91's second criterion and `simulation.ts`
 * explains it at length; this file is the caller that must not undo it.
 *
 * It also refuses to construct its own store, transport or renderer. All three
 * arrive as props, for the reason `AppShell.tsx` gives about every other screen:
 * the accessibility suite renders this route on a machine with no WebGL, no
 * Bluetooth adapter and no IndexedDB worth the name, and a component that built
 * its own could not be rendered there at all.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type JSX,
  type RefObject,
} from 'react';

import {
  isCircuitRouteId,
  isLevelRouteId,
  isPresetRouteId,
  type BicyclePaint,
  type KitColour,
  type RiderBody,
} from '@onyourleft/store';

import { riderMassFor } from '../athlete/mass';
import type { CameraThrottle } from '../camera/session';
import type { SidePairingPort } from '../camera/side-pairing-port';
import {
  SIDE_CAMERA_LABEL,
  SIDE_CAMERA_ON_RIDE_TEXT,
  sideCameraLine,
  sideCameraLost,
  sideCameraLostEvent,
  sideCameraLostNotice,
  sideCameraOnRide,
  sideCameraStoppable,
} from '../ride/side-camera';
import type { LapFigures } from '../recording/laps';
import type { RideTotals } from '../recording/totals';
import { useSideCamera, type SideCameraOnRideState } from '../ride/useSideCamera';
import {
  KEEP_SCREEN_ON_LABEL,
  RIDE_MAY_STOP_SPOKEN,
  RIDE_MAY_STOP_WITH_SCREEN_OFF,
} from '../ride/controller';
import { StatusMessage } from '../design/StatusMessage';
import { advanceCrank, cadenceTurns, turningCadence } from './bicycle';
import { settleGhostOutcome, type GhostOutcome } from './ghost-outcome';
import { gapAgainst, type ChasedGap, type TrainerLine } from './hud/fields';
import { DraftStrengthControl } from './hud/DraftStrengthControl';
import { HudPanel } from './hud/HudPanel';
import { NO_SCREEN_LOCK, type ScreenLock, type ScreenLockSource } from './hud/wake-lock';
import { pacerChoice } from './pacer-choice';
import { companyKept, readPacerKept, writePacerKept } from './pacer-preference';
import {
  AI_PACER_NOTICE_LABEL,
  ModelPacer,
  modelPacerInput,
  modelPacerTerrain,
} from './model-pacer';
import type { PacerDoing } from './pacer-doing';
import { DEFAULT_WIND_FROM_BEARING, windChoice } from './wind-choice';
import {
  ARRIVING_REALISTIC_QUALITY,
  deviceRung,
  DISPLAY_RATE,
  INITIAL_QUALITY,
  keepsShadowMap,
  nextWorldQuality,
  qualitySettings,
  realisticWorldArrived,
  readShadowMapChoice,
  rungFor,
  startingEdgeSmoothing,
  startingRenderScaleCap,
  TARGET_FRAMES_PER_SECOND,
  worldRung,
  type EdgeSmoothing,
  type QualityLevel,
  type QualitySettings,
  type RenderScaleDevice,
  type WorldQualityState,
} from './quality';
import {
  MODE_ENDED_LABEL,
  modeEndedText,
  RIDE_STOPPED_LABEL,
  lateSceneryFaultLog,
  rideFaultLog,
  rideStoppedText,
  type RideMode,
} from './ride-fault';
import { REALISTIC_WORLD_LEFT_NOTICE, realisticWorldNotice } from './realistic-assets';
import { writeRealisticReport } from './realistic-report';
import {
  REALISTIC_LOADING_TEXT,
  SIMPLE_WORLD_OFFERED_AFTER_MS,
  START_SIMPLE_TEXT,
  START_WITHOUT_SCENERY_TEXT,
  corridorRead,
  corridorReadEnded,
  worldWait,
  type CorridorRead,
  type WorldWait,
} from './realistic-start';
import { RealisticWatch } from './realistic-watch';
import { readDraftReadingChoice } from './draft-preference';
import { readSoloDraftChoice } from './solo-draft-preference';
import { readRiderDraftChoice, writeRiderDraftChoice } from './rider-draft-preference';
import { draftedRide, soloDraftPercent, type SoloDraftSources } from './solo-draft';
import { readRealisticWorldChoice } from './world-preference';
import { readHolidayDecorations } from './holiday-preference';
import {
  readRideSkyChoice,
  rideLookOf,
  rideSkySeed,
  rideWeatherOf,
  writeRideSkyChoice,
  type RideSkyChoice,
} from './ride-sky';
import { deviceToday, NO_SEASON, seasonOn, type CalendarDay, type Season } from './season';
import { routeHemisphere, routeLatitudeMagnitude } from './world';
import { createGradientSession, type GradientSession, type GradientSessionState } from './gradient';
import {
  NO_GAME_TRAINER,
  trainerRoadNotice,
  trainerRoadPromise,
  type GameNotRecordedReason,
  type GameTrainer,
  type GameTrainerPort,
} from './trainer-port';
import { DEFAULT_RIDING_POSITION, rideConditionsFor, type RidingPosition } from './rider';
import { pacerBodyFor } from './rider-body';
import { FramePacer } from './frame-pacer';
import { movingCarMemory, sceneFrame, trafficRoadOf, type MovingCarMemory } from './scene';
import { drawnLine } from './drawn-line';
import {
  dampedHeading,
  dampedLookAhead,
  easedGroupRideShare,
  groupRidePose,
  pivotDuringUTurn,
  REFERENCE_ASPECT,
  turnedPose,
  type GroundHeading,
} from './camera';
import { ACCOUNT_UNCONFIRMED_TEXT } from '../instance/account-unconfirmed';
import type { PacerPort, PacerStatus } from '../instance/pacer-port';
import type { RoomConnection, RoomPort } from '../net/room-port';
import type { RoomRace, RoomReportReason } from '../net/room-session';
import type { EnteredRoom, RoomsPort } from '../net/rooms-port';
import { Button } from '../design/Button';
import { RaceResult } from '../rooms/RaceResult';
import { RoomPanel, type RoomBuiltInCourses } from '../rooms/RoomPanel';
import {
  voiceLinkShown,
  voiceNoticeAfter,
  type VoiceNotice as RoomVoiceNotice,
} from './room-voice';
import { VoiceButton, VoiceNotice } from './hud/VoiceNotice';
import {
  acrossTheRoomsLine,
  countdownRace,
  heldOnTheLine,
  nextToFollow,
  placeAcrossOf,
  RACE_NOTICE_LABEL,
  RACE_TEXT,
  raceEvent,
  raceFactOf,
  raceNotice,
  draftEvent,
  riderEvents,
  ROOM_LOST_SPOKEN,
  ROOM_NOTICE_LABEL,
  roomFrame,
  roomRideNotice,
  roomRideState,
  type RoomFrame,
  type RoomRideState,
} from './room-ride';
import { GameSimulation, ghostClock, SIMULATION_STEP_SECONDS, type GameState } from './simulation';
import { corridorOrigin } from './terrain';
import type { DeliveryWeatherFrame, GameRenderer, GameView as RendererView } from './port';
import { NO_SENSORS, type GameSensors } from './sensors';
import { CaptureRecording } from './capture-recording';
import {
  CaptureCues,
  CaptureLog,
  CaptureSensors,
  captureGhostTrack,
  captureRider,
  captureSceneFromHash,
  captureStorage,
  publishCaptureFrame,
  type CaptureCue,
} from './capture-scene';
import { captureExposure, captureFilm, publishNegative, type CaptureFilm } from './capture-film';
import { captureRoom } from './capture-room';
import { captureOpenWorldStart, captureStreetName } from './capture-free-ride';
import { CaptureWorkout } from './capture-workout';
import {
  PREVIEW_REFUSED,
  simulatedClock,
  simulatedRideSentences,
  simulatedRiderFromHash,
  simulatedRiderKey,
  simulatedStartMetres,
  SimulatedRiderSensors,
  type SimulatedRider,
} from './simulated-rider';
import { speedUnit, spokenDistanceUnit } from '../units/format';
import {
  EASED_SPOKEN_PREFIX,
  isEasedAnnouncement,
  workoutRescueHeadline,
  workoutRescueText,
} from '../workout/rescue-text';
import {
  holdAnnouncement,
  holdHudLine,
  holdSentence,
  NOTHING_ANNOUNCED,
  type HoldAnnounced,
  type WorkoutHold,
} from '../workout/hold-text';
import {
  planChangeAnnouncement,
  planDiscardedAnnouncement,
  REPLAN_LABEL,
  REPLANS_OFF,
} from '../workout/replan-text';
import {
  announce,
  INITIAL_ANNOUNCER,
  withdrawPending,
  remainingFrom,
  type AnnouncementEvent,
  type AnnouncerState,
} from './hud/announce';
import { slopeEvent, slopesOf, type Slope, type SlopeAnnounced } from './hud/climb-ahead';
import { LAP_NOTICE_SECONDS, lapSummary, type LapSummary } from './hud/lap-text';
import {
  RIDE_NOTICE_AFTER_SECONDS,
  RIDE_NOTICE_SECONDS,
  rideNoticeHeld,
  rideNoticeOn,
  streakNotice,
  type RideNotice,
} from './hud/ride-notice';
import {
  courseEndEvent,
  courseLapsDone,
  courseLineEvent,
  courseProgressEvent,
} from './course-laps';
import { readMusicAndMaster } from './audio-mix';
import type { CueOutput } from './audio-port';
import { groupRideLineSound, RideCues } from './audio-cues';
import { GameEffects } from './game-effects';
import {
  DEFAULT_CUES,
  readCuePreference,
  writeCuePreference,
  type CuePreference,
} from './cue-preference';
import { SoundControls } from './SoundControls';
import {
  BUILT_IN_CIRCUITS_TEXT,
  firstPreset,
  PRESET_ROUTES_TEXT,
  RoutePicker,
  type DeliveryCourse,
  type PresetCard,
  type RecordingOffer,
  type RidableRoute,
} from './StageChooser';
import { sharedCueOutput } from './web-audio';
import { deliverySounds } from './delivery/delivery-sounds';
import type { CorridorState, WorldCorridor } from './world-data/corridor';
import {
  describeOpenWorldRefusal,
  isOpenWorldRouteId,
  type OpenWorldRefusal,
  type OpenWorldSession,
  type OpenWorldSessions,
} from './open-world/ride';
import {
  alongRoad,
  alongView,
  type OpenWorldRoad,
  type OpenWorldRoadView,
} from './open-world/road';
import type { OpenWorldStart } from './open-world/start';
import {
  createJunctionChoice,
  pressesOfWays,
  type JunctionChoice,
  type TurnPress,
  type WayPress,
} from './open-world/junction-choice';
import {
  junctionEvent,
  junctionSpoken,
  NO_JUNCTION_ANNOUNCED,
  type JunctionAnnounced,
} from './hud/junction-text';
import { OSM_ATTRIBUTION } from '../map/basemap';
import type { MapHostNotice } from '../map/map-host';
import { MAP_NOTICE_LABEL, RIDE_MAP_NOTICE_TEXT, useRideMapNotice } from '../map/MapHostNotice';
import { cornerCredit, HEIGHTS_UNAVAILABLE_NOTICE } from './open-world/heights-text';
import {
  prepareLateScenery,
  rideScenerySteps,
  sceneryAgain,
  type PlannedRide,
  type RideScenery,
  type RideSceneryChoice,
} from './late-scenery';
import { composedSteps, unmappedGround } from './composed/composed-scenery';
import type { Composition } from './composed/composition-file';
import type { StoredIndex } from './light-file';
import { clearLoadParts, loadPart } from './load-marks';
import { finished, inTasks, nextTask } from './steps';
import type { MappedTown } from './settlements';
import {
  climbLeadIn,
  climbsSpoken,
  DEFAULT_ANNOUNCEMENTS,
  deviceStorage,
  readAnnouncementPreference,
  type AnnouncementPreference,
  type PreferenceStorage,
} from './hud/announce-preference';
import { hudReadings } from './hud/fields';
import { useUnits } from '../units/context';
import { platformCapacitor, shellKind } from '../support/capacitor';
import {
  gameDeliveryFromHash,
  gamePlayFromHash,
  gameRouteFromHash,
  hrefFor,
  routeById,
} from '../shell/routes';
import { useOffered } from '../shell/offered';
import { useRideBack } from '../shell/ride-back';
import { useRideLeave } from '../shell/ride-leave';
import { useRecordingGuard } from '../ride/useRideController';
import { END_RIDE_TEXT, EndRideQuestion, type EndRideStep } from '../ride/EndRideQuestion';
import { readDeliveryProgress } from './delivery/delivery-progress';
import { countCourses } from './delivery/courses';
import type { LevelFile } from './delivery/levels/level-file';
import { chosenSky, type LevelWeatherChoice } from './delivery/levels/level-weather';
import { levelCardChosen } from './delivery/levels/level-card-chosen';
import {
  levelCorridor,
  levelOfRouteId,
  levelRoute,
  type ListedLevel,
} from './delivery/levels/levels';
import { eyeLateralBesideParkedCars } from './delivery/camera-clear';
import {
  clearOfTraffic,
  deliveryTraffic,
  trafficSway,
  type DeliveryTraffic,
} from './delivery/traffic';
import { levelStanding, readLevelProgress } from './delivery/level-progress';
import { deliveryInView } from './delivery/in-view';
import { noDeliveryCount } from './delivery/targets';
import { layNameTags, nameTags } from './name-tags';
import {
  HUD_PANELS_SELECTOR,
  boxesOver,
  layOffScreenMarkers,
  offScreenMarkers,
  type PageBox,
} from './off-screen-marker';
import {
  drawnRiderDistance,
  endDeliveryRide,
  keepDeliveryWeek,
  keepLevelFinished,
  nextHouse,
  startDeliveryRide,
  stepDeliveryRide,
  throwSideOn,
  type DeliveryRide,
} from './delivery/ride-round';
import { sidewaysSpeedOf, steeredLateralFor, steerToLane, steerToward } from './delivery/steer';
import { crashFrom, crashShare, crashSideFor, type DrawnCrash } from './delivery/crash-look';
import { dampedSway } from './lane-change-lean';
import type { ControllerPort } from './delivery/controller-port';
import type { LaneInputPort } from './delivery/lane-input-port';
import type { SteerInputPort } from './delivery/steer-port';
import {
  CARRIAGEWAY_HALF_WIDTH_METRES,
  PARCEL_THROW_SPEED_METRES_PER_SECOND,
  TARGET_CATCH_RADIUS_METRES,
  type ThrowSide,
} from './delivery/throw';
import type { ThrowInputPort } from './delivery/throw-input-port';
import type { ItemInputPort } from './lap-race/item-input-port';
import {
  answerLapRaceRide,
  askLapRaceRide,
  LAP_RACE_RIDER_ID,
  askRaceItem,
  askRaceLane,
  countLapRaceDown,
  lapRaceModelNote,
  lapRaceStandingsNote,
  lapRaceRideFact,
  startedLapRaceRide,
  lapRaceCounting,
  lapRaceDrawing,
  lapRaceFrame,
  lapRaceHeard,
  lapRaceHud,
  lapRaceBotConditions,
  lapRaceChoiceRaceable,
  lapRaceSaid,
  startLapRaceRide,
  lapRaceAssisted,
  stepLapRaceRide,
  type LapRaceRide,
} from './lap-race/ride-race';
import { raceLapToKeep } from './lap-race/best-lap';
import { DEFAULT_LAP_RACE_CHOICE, type LapRaceChoice } from './lap-race/choice';
import {
  groupRideSetup,
  groupRideUnavailable,
  groupSpeedText,
  groupSpeedTyped,
  groupPullSecondsOffered,
  readGroupRideKept,
  writeGroupRideKept,
  type GroupRideChoice,
} from './group-ride/choice';
import { GroupPlanner, groupPlanner } from './group-ride/plan-solve';
import type { GroupRideSuggestPort } from './group-ride/suggest-port';
import {
  groupPullOffWithin,
  groupRideDrawing,
  groupRideFact,
  groupRideFinished,
  groupRideLineOf,
  groupRideTimed,
  groupRideStrip,
  changeGroupPullLength,
  groupRetargetWant,
  pressGroupPullOff,
  pressGroupTarget,
  setGroupSitIn,
  takeGroupRetarget,
  startGroupRideSession,
  stepGroupRideSession,
  type GroupRideSession,
} from './group-ride/ride-group';
import type { ModelTacticsPort, TacticsStatus } from './lap-race/model-tactics-port';
import {
  askRoomItem,
  askRoomLane,
  roomLapRaceDrawing,
  roomLapRaceState,
  startRoomLapRace,
  stepRoomLapRace,
  type RoomLapRaceRide,
} from './lap-race/room-race';
import { lapRaceInView } from './lap-race/in-view';
import {
  groupRideCueEvent,
  groupRideCueShowing,
  GROUP_RIDE_PAUSED_TEXT,
  groupRidePullLengthEvent,
  type GroupRideLineShown,
} from './hud/group-ride-hud';
import { groupCueNotice } from './hud/GroupRideCue';
import { lapRaceStandings, riderEntry, type LapRaceHud } from './hud/lap-race-hud';
import { nearbyRiders, pacerEntrant } from './hud/nearby-riders';
import {
  deliveryEvents,
  deliverySpoken,
  HOUSES_NOT_READY_TEXT,
  NO_ROUND_LABEL,
  NOTHING_OWED,
  oweCrash,
  oweLanded,
  oweObstacleAhead,
  oweNoRound,
  oweSkipHouse,
  oweRoundChange,
  oweRoundOver,
  TOO_FEW_HOUSES_TEXT,
  TOWN_LOADING_TEXT,
  type DeliveryOwed,
} from './hud/delivery-announce';
import { lineOffsetAt, racingLine } from './racing-line';
import {
  createRecentTrace,
  sampleSecond,
  type RecentTrace,
  type TraceSample,
} from './hud/recent-trace';
import {
  DEFAULT_HUD_LAYOUT,
  powerView,
  readHudLayout,
  type HudLayoutPreference,
  type HudPowerView,
} from './hud/hud-layout-preference';
import { createPowerAverage, type PowerAverage } from './hud/power-average';
import {
  elevationAt,
  ghostDistanceAt,
  gradePercent,
  metres,
  metresPerSecond,
  pacerGap,
  seconds,
  type BeatsPerMinute,
  type BotPacerPlan,
  type CueLevel,
  type GhostTrack,
  type GroupRideKind,
  type Kilograms,
  type RouteProfile,
  type Seconds,
  type TimeInZones,
  type Watts,
  type Wind,
  type WorkoutRescue,
} from '@onyourleft/domain';

// #940: the chooser's own module now; re-exported so every caller keeps one import.
export type { RidableRoute } from './StageChooser';

/**
 * How many directed pacer rides this page has begun — #2727: each hands the
 * ride controller its own count (`PacerRideFacts.gameRide`), which is how a
 * second directed ride in one recording begins a log of its own. The page's
 * and not a view's: a view left and opened again in one recording would
 * otherwise count from nought again and hand the number the last ride had.
 */
let directedGameRides = 0;

/** What asking for another rider's ghost came to — #331. */
export type RiderGhostLoad =
  | { readonly kind: 'ghost'; readonly rider: string; readonly track: GhostTrack }
  /** Nobody who agreed to be raced has a usable attempt on this route. */
  | { readonly kind: 'none' }
  /** The instance could not be asked, or did not answer with a ghost. */
  | { readonly kind: 'unavailable' };

/**
 * What the rider is told on the picker when another rider's ghost was asked
 * for and none came — #331. The ride does not start, so a rider who chose a
 * race is never quietly given a ride alone.
 */
export const RIDER_GHOST_REFUSAL_TEXT: Readonly<Record<'none' | 'unavailable', string>> = {
  none:
    'No rider who agreed to be raced has ridden this route yet. Turn off “Race another ' +
    'rider’s ghost” to ride it without one.',
  unavailable:
    'Your instance did not answer with a ghost, so the ride did not start. Try again, or turn ' +
    'off “Race another rider’s ghost”.',
};

/** What the game screen needs from the rest of the app. */
export interface GamePort {
  /** The rider's saved routes (#89, #73). */
  listRoutes(): Promise<readonly RidableRoute[]>;
  /**
   * The app's built-in lap-race circuits — #2293, ADR 0064: shipped in the
   * bundle (`circuits/circuits.ts` §`loadBuiltInCircuits`), each with an id
   * in the `circuit:` namespace, raced solo against bots — and, since #4590
   * (ADR 0115), offered as a room's course. Absent, neither offers one. ⚠️ An optional member threaded
   * through JSX, so a `main.tsx` that stopped supplying it is GREEN in
   * `check:wiring`; `circuits/circuits-wiring.test.tsx` is what goes red.
   */
  listCircuits?(): Promise<readonly RidableRoute[]>;
  /**
   * The app's built-in preset routes on famous US roads — #4335, ADR 0112:
   * shipped in the bundle (`presets/presets.ts` §`loadBuiltInPresets`), each
   * whole route and trainer segment with an id in the `preset:` namespace,
   * ridden alone like one of the rider's own routes — and, since #4590 (ADR
   * 0115), offered as a room's course. Absent, neither offers one. ⚠️ An optional member threaded
   * through JSX, so a `main.tsx` that stopped supplying it is GREEN in
   * `check:wiring`; `presets/presets-wiring.test.tsx` is what goes red.
   */
  listPresets?(): Promise<readonly PresetCard[]>;
  /**
   * What is planted and set out by eye beside a built-in route — #4645,
   * `composed/compositions.ts` §`compositionFor` — or `undefined` for every
   * route with none. ⚠️ Optional, as {@link listPresets} is:
   * `composed/composition-wiring.test.tsx` is what goes red.
   */
  composition?(routeId: string): Promise<Composition | undefined>;
  /**
   * The stored light of a built-in route for its trees as they stand in
   * `nature` — #4641, #4846, `light-index.ts` §`storedIndexFor` — or
   * `undefined` for every route with none. ⚠️ Optional, as
   * {@link listPresets} is: `stored-light-wiring.test.tsx` is what goes red.
   */
  storedShade?(routeId: string, nature: Season['nature']): Promise<StoredIndex | undefined>;
  /**
   * Keep a lap of one of the rider's loops, ridden in a solo lap race, as its
   * best lap if it is the fastest — #2319 (`@onyourleft/store`
   * §`ActivityStore.recordBestLap`), read back as
   * {@link RidableRoute.bestLapSeconds}. `route` is a saved route's id, never
   * a circuit's or a level's; `lap` is the lap's moving time in seconds.
   * Absent, nothing is kept. ⚠️ An optional member, so a `main.tsx` that
   * stopped supplying it is GREEN in `check:wiring`;
   * `lap-race/best-lap-wiring.test.ts` is what goes red.
   */
  recordBestLap?(route: string, lap: number): Promise<void>;
  /**
   * The app's built-in Delivery levels, as the Delivery picker lists them —
   * #2362, ADR 0065 D-8.1: each one's id, name, length and houses, from
   * `delivery/levels/catalogue.ts`, **reading no level file** (D-2.5). Solo
   * Delivery rounds only. Absent, the picker offers none. ⚠️ An optional
   * member, for {@link listCircuits}' reason; `delivery/levels/levels-wiring.test.tsx`
   * is what goes red.
   */
  listDeliveryLevels?(): Promise<readonly ListedLevel[]>;
  /**
   * One built-in level, read in full — #2362: only the file of the level
   * the rider chose (D-2.5). `undefined` for an id the app does not ship.
   * Its id is the `level:` route id's second half (`levels.ts`
   * §`levelOfRouteId`).
   */
  loadDeliveryLevel?(id: string): Promise<LevelFile | undefined>;
  /**
   * The ghost for the rider's best previous attempt on a route, if any.
   *
   * ⚠️ Returns `undefined` rather than throwing when there is none. The
   * athlete-scoping that makes this the rider's **own** attempt is in
   * `ActivityStore.listRouteAttempts`, whose index cannot be queried without an
   * athlete — see `packages/domain/src/ghost/replay.ts` for why it is there and
   * not in the replay code.
   */
  loadGhost(routeId: string): Promise<GhostTrack | undefined>;
  /**
   * Whether this device can ask its instance for ANOTHER rider's ghost — #331.
   * Read from this device alone, sending nothing; absent, the choice is never
   * drawn. A rider with no instance loses this and nothing else.
   */
  riderGhostOffered?(): boolean;
  /**
   * The AI pacer — #2712, ADR 0072; #2835, ADR 0083: every few seconds this
   * device decides what the pacer does, from the rider's gap and the road,
   * and a model on its instance writes a line of feedback
   * (`instance/pacer-port.ts`). Absent, or not `offered()`, the
   * choice is never drawn and nothing is sent: a rider with no instance
   * loses this and nothing else. ⚠️ An optional member threaded through JSX,
   * so a `main.tsx` that stopped supplying it is GREEN in `check:wiring`;
   * `game/model-pacer-wiring.test.tsx` is what goes red.
   */
  aiPacer?: PacerPort;
  /**
   * The rider's OWN threshold power, or `undefined` when they have set none —
   * #2077: the zone indicator is drawn from it and from nothing substituted
   * (`analysis/thresholds.ts` is the one place a default is, and it is not for
   * the HUD: a zone of a threshold the rider never set is a guess). Read once
   * as the game opens. Absent, there is no zone indicator.
   */
  ownThresholdPower?(): Promise<Watts | undefined>;
  /**
   * The rider's current riding streak, in weeks, from the rides on THIS device
   * — #2388, for a light ride notice (`hud/ride-notice.ts`). Read once as the
   * game opens; nothing here asks an instance. Absent, there is no streak
   * notice. @see ride-streak.ts
   */
  rideStreak?(): Promise<number>;
  /**
   * The rider's OWN threshold heart rate, or `undefined` when they have set
   * none — #2760: the AI pacer is told the heart-rate zone only of a
   * threshold the rider set, never a default. Read once as the game opens.
   */
  ownThresholdHeartRate?(): Promise<BeatsPerMinute | undefined>;
  /**
   * The rider's OWN recent solo pace, for the group ride's suggested speed —
   * #3423 (`group-ride/suggest-port.ts`): the local athlete's rides on this
   * device and only theirs. Read once as the game opens; nothing is sent and
   * nothing is kept. Absent, nothing is suggested. ⚠️ An optional member, so
   * a `main.tsx` that stopped supplying it is held by `check:wiring`'s
   * `WIRE001` on `suggest-port.ts`, which only `main.tsx` imports.
   */
  groupRideSuggest?: GroupRideSuggestPort;
  /**
   * ONE other rider's consented attempt on a route, as a ghost — #331, ADR
   * 0039. Fetched from the instance by the route's digest
   * (`instance/ghost-port.ts`); never more than one, and never stored.
   */
  loadRiderGhost?(routeId: string): Promise<RiderGhostLoad>;
  /**
   * The chosen route's corridor of map features — #1539, ADR 0054 D-2: from
   * the store, or read once from the configured basemap archive. Called when
   * a route is chosen on the picker; `progress` is how far a read has got.
   * A read still running when the ride starts runs on for that ride (#4408,
   * ADR 0116): its corridor is drawn into the ride from past what the rider
   * can see (`late-scenery.ts`), and the read is abandoned when the ride ends.
   *
   * Optional, as {@link riderGhostOffered} is: with no port, the game is
   * exactly today's. ⚠️ An optional member threaded through JSX, so a
   * `main.tsx` that stopped supplying it is GREEN in `check:wiring`
   * (§Limits); `world-data/corridor-wiring.test.tsx` is what goes red.
   */
  loadWorldCorridor?(
    route: RidableRoute,
    signal: AbortSignal,
    progress: (state: CorridorState) => void,
  ): Promise<CorridorState>;
  /**
   * The open-world ride — #2896: the start the picker handed over, taken
   * once as the screen opens, and a session on it that reads the start's
   * blocks, builds the street graph, snaps the start to a street and hands
   * back the rolling route's first view as a picker card
   * (`open-world/session.ts`). Stopped when the ride ends or the screen is
   * left. ⚠️ An optional member threaded through JSX, so a `main.tsx` that
   * stopped supplying it is GREEN in `check:wiring`;
   * `open-world/session-wiring.test.ts` is what goes red.
   */
  readonly openWorld?: OpenWorldSessions | undefined;
  /**
   * The rider's live sensor readings, sampled per frame.
   *
   * Returns `GameSensors` rather than a bag of numbers so the three-state
   * distinction survives the trip — `sensors.ts` explains why "nobody paired a
   * strap" and "the strap dropped" must not render alike.
   */
  readSensors(): GameSensors;
}

export interface GameViewProps {
  readonly port?: GamePort | undefined;
  /**
   * The camera, so a phone that has run out of headroom stops encoding
   * photographs before it starts thinning the world (#382).
   *
   * ⚠️ **Narrowed to one method on purpose** — `camera/session.ts`
   * §`CameraThrottle`. The game may say "not now"; it may not turn a camera on,
   * off, or take a picture with one.
   *
   * `undefined` wherever there is no camera port, which is every browser
   * without one, every page opened from the disk, and the accessibility suite.
   */
  readonly camera?: CameraThrottle | undefined;
  /**
   * A steering controller paired on the Devices screen — #1826, #1827. A
   * Delivery round's HUD hands its lane changes, lanes and throws to the
   * round's ports (`hud/ControllerIntents.tsx`); no other ride reads it, and
   * a room runs no round (DL9). ⚠️ An optional prop threaded through JSX:
   * `delivery-wiring.test.tsx` §"#1827" drives it.
   */
  readonly controller?: ControllerPort | undefined;
  /**
   * Loads the renderer, lazily.
   *
   * ⚠️ A loader rather than the renderer itself, following `map={loadMapPort}`
   * and for the same reason: `three` is about 600 kB, and a rider who never
   * opens this screen — every rider on the Phase 1 web milestone — must never
   * download it. `pnpm run build` shows the split, and this is the line that
   * causes it: importing `three-renderer.ts` at module scope here would fold it
   * into the entry chunk and no amount of comment would undo that.
   */
  readonly renderer?: (() => Promise<GameRenderer>) | undefined;
  readonly screenLock?: ScreenLockSource | undefined;
  /**
   * What the rider weighs, from the athlete row (#325).
   *
   * ⚠️ **The athlete's own mass, not `RideConditions.totalMass`.** The bicycle
   * is added by `rider.ts` §`rideConditionsFor` and only there, because the two
   * are different quantities and `AthleteRecord.mass` is the first.
   *
   * `undefined` is an ordinary state — a rider who has never entered one, or a
   * browser with no athlete row — and it means the documented default is
   * ridden. The substitution is `athlete/mass.ts` §`riderMassFor` and happens
   * nowhere else, so this prop stays honestly optional all the way down rather
   * than arriving pre-defaulted by whichever caller thought of it first.
   *
   * ⚠️ **A prop rather than a `GamePort` read**, and not an accident: the shell
   * holds the live value so that a rider who changes their weight on the
   * settings screen and then opens the game is ridden at the new one without a
   * reload, and a per-frame or per-ride store read would be a second answer to
   * a question the shell already has. `AppShellProps.riderMass` is the other
   * half.
   */
  readonly riderMass?: Kilograms | undefined;
  /**
   * The main colour of the rider's kit, from the athlete row (#623).
   *
   * `undefined` is a rider who has never chosen, and is drawn as the house
   * kit — by `bicycle.ts` §`riderKitFor`, the one place that substitutes it,
   * which the renderer calls. A prop from the shell's live value for
   * {@link riderMass}'s reason: a rider who changes it in Settings and then
   * opens the game rides in it without a reload.
   */
  readonly kitColour?: KitColour | undefined;
  /**
   * Which rider they chose to be drawn as — #2839: the athlete row's
   * `riderBody`, undefaulted. `undefined` is a rider who has never chosen, and
   * is drawn as the default by `rider-body.ts` §`riderBodyFor`, which the
   * renderer calls. A prop from the shell's live value, for
   * {@link kitColour}'s reason.
   */
  readonly riderBody?: RiderBody | undefined;
  /**
   * The paint of the rider's bicycle in the realistic world, from the athlete
   * row (#5046). `undefined` is a rider who has never chosen, who rides the
   * default by `realistic-assets.ts` §`bicycleSchemeFor`. A prop from the
   * shell's live value, for {@link kitColour}'s reason.
   */
  readonly bicyclePaint?: BicyclePaint | undefined;
  /**
   * The trainer this ride may send the road to — #362.
   *
   * ⚠️ **Optional, and its absence is the ordinary browser case.** The
   * accessibility suite renders this route with no ports at all, and a rider on
   * a power meter has no trainer to drive; both arrive here as `undefined` and
   * both ride a road nothing is told about. What is *not* ordinary is a rider
   * whose trainer is paired, controllable and refusing gradients without being
   * told — `trainer-port.ts` §`trainerRoadNotice` is the sentence for each of
   * those, and {@link GameTrainerKind} is why there are four of them rather
   * than a boolean.
   */
  readonly trainer?: GameTrainerPort | undefined;
  /** Injected so a test can drive the loop without a real animation frame. */
  readonly now?: (() => number) | undefined;
  /**
   * What the frame pacer and the quality ladder time an animation frame by,
   * given the timestamp its callback was handed. Absent, it is `now` where a
   * test injects one, and otherwise that timestamp itself ({@link
   * animationFrameTime}, #4955). A simulated ride (#1992) sets it because its
   * `now` runs faster than the wall, and a 16.7 ms frame read on it is 16.7k ms,
   * which the ladder would count as a hot frame and drop the world for.
   */
  readonly frameNow?: ((frameAt: number) => number) | undefined;
  /**
   * The rider's local calendar day — #1622. Read ONCE, when a live ride
   * starts, for the ride's holiday (`season.ts`). Absent, it is this device's
   * own clock in its own time zone (`season.ts` §`deviceToday`); a test
   * injects one so it can cross midnight mid-ride.
   */
  readonly today?: (() => CalendarDay) | undefined;
  /**
   * Where the ride's non-speech sounds go — #400. The platform's own Web Audio
   * (`web-audio.ts` §`sharedCueOutput`) unless a test hands in a double; the
   * default IS the production wiring, so a shell that passes nothing still
   * sounds, and jsdom — which has no Web Audio — gets a silent no-op.
   */
  readonly sounds?: CueOutput | undefined;
  /**
   * Told when a ride takes the screen over, and when it hands it back — #423.
   *
   * While a ride runs the world is full-bleed and the page chrome — the app
   * header, the navigation, the route's `h1` and its summary, the footer — is
   * **absent**, not covered. This is how the shell finds out: `true` when a
   * ride starts, `false` when it ends *or when this component unmounts*, which
   * is what stops a rider who leaves with the browser's own Back button being
   * left on some other page with no header.
   *
   * ⚠️ **Absent rather than hidden, and that is docs/agents/accessibility.md §4e rather than
   * taste.** The accessibility suite loads no stylesheet, so a header hidden
   * with `display: none` is, to `tabbableElements`, eleven focusable links —
   * and to a keyboard user behind an opaque full-bleed stage it is eleven tab
   * stops with no visible focus. The shell does not render it at all.
   *
   * ⚠️ **An optional prop nobody supplies is the hole `check:wiring` states it
   * cannot see** (§4j, its third §Limits entry), so the other half is pinned by
   * a test rather than trusted: `shell/immersive.test.tsx` starts a ride through
   * the real shell and asserts the header goes and comes back.
   *
   * ## How a rider leaves a ride mid-way, which #423 asks to have recorded
   *
   * **By pressing *End ride*, and that is the only control on the screen that
   * leaves.** There is deliberately no navigation on the stage: a link a gloved
   * thumb can brush is a ride ended by accident, with the trainer released
   * under somebody who is still pedalling, and *End ride* is
   * `CONTROL_MINIMUM_PIXELS` square precisely so that it is pressed on purpose.
   * *Pause* is beside it for everything short of leaving. The platform's own
   * Back — the browser's button, Android's gesture — still works and is an
   * unmount, which {@link teardown} already treats exactly as *End ride*: the
   * trainer is released through the ride controller's one release (#372), the
   * screen lock is released and the GL context is destroyed.
   *
   * ⚠️ **None of this touches a recording or a workout.** `RideSession` is
   * mounted in `AppShell` *above* the router for exactly this reason, and the
   * shell goes on rendering it while the chrome is absent.
   */
  readonly onImmersive?: ((immersive: boolean) => void) | undefined;
  /**
   * Whether the setup's chosen card is a built-in Delivery level — #2362,
   * round 4 of PR #2378's review: the shell's line under the title follows the
   * chosen card, not the address. Told `false` when it stops being one, when
   * a ride starts and when this unmounts.
   */
  readonly onLevelChosen?: ((chosen: boolean) => void) | undefined;
  /**
   * Whether the setup is Delivery's own — #2579: the shell titles the page
   * as Delivery's while it is. Told `false` when the rider asks for the whole
   * setup, when a ride starts and when this unmounts.
   */
  readonly onDeliverySetup?: ((focused: boolean) => void) | undefined;
  /**
   * The tablet's side-camera pairing — #551. While a phone is paired its state
   * is one line on the HUD, its link going is said through the HUD's one
   * region, and *Stop side camera* is on the stage while it films.
   *
   * ⚠️ **Nothing here is a picture** (ADR 0033, the owner's ruling on #527):
   * what is read is `camera/side-pairing-port.ts` §`SideControlState`, which
   * is words about a phone. `ride/side-camera.ts` is the whole of what a ride
   * does with it.
   *
   * ⚠️ An optional prop threaded through JSX, so a shell that stops passing it
   * is green in `check:wiring` (§Limits); `game/side-camera-hud.a11y.test.tsx`
   * starts a ride through the real shell and reads the HUD, which pins it.
   */
  readonly sidePairing?: SidePairingPort | undefined;
  /**
   * Other real riders — #782, #783: the room port `main.tsx` builds
   * (`net/room-port.ts`). A ride joins a room only when it also has a
   * {@link roomId}; without one, or with no instance, it rides exactly as it
   * did before rooms existed (ADR 0036 D-3: a rider with no instance loses
   * nothing).
   */
  readonly room?: RoomPort | undefined;
  /**
   * Which room a ride joins, when the shell names one — a test and the browser
   * gate. ⚠️ **The product's own source since #784 is the picker's room panel**
   * (`rooms/RoomPanel.tsx`): a room made on one of the rider's routes, or joined
   * by its code, is entered there and ridden from there, and wins over this.
   */
  readonly roomId?: string | undefined;
  /**
   * Whether the rider made the shell's {@link roomId} — a test and the browser
   * gate. Only the room's creator is offered *Start the race* (the owner's
   * ruling of 2026-09-30). The product knows it from the room the panel
   * entered (`EnteredRoom.madeIt`, #948).
   */
  readonly madeTheRoom?: boolean | undefined;
  /**
   * A rider's rooms — #784, #785: making one on your own route, joining one by
   * its code, starting a race and reading its result (`net/rooms-port.ts`).
   * `main.tsx` builds it over the instance this device is connected to.
   * Absent, the picker's room panel says where to connect and offers nothing.
   */
  readonly rooms?: RoomsPort | undefined;
  /**
   * Run a Delivery round in the ride — #1816, ADR 0059 (epic #1803). Read at
   * the press, and only for a solo ride on a corridor with mapped houses: a
   * ride in a room never runs one (DL9), and a route the pick finds fewer
   * than three houses on has none (#1818). Absent — the product —
   * the chooser's *Ride a Delivery round* decides, with the realistic world
   * chosen (#1818, DL6), or the developer route (`shell/routes.ts`
   * §`gameDeliveryFromHash`, `#/game?delivery=on`). A test sets it.
   *
   * ⚠️ **Nothing of a round reaches the trainer** (DL5, ADR 0059 D-2): the
   * round reads the simulation's distance and speed and writes to nothing but
   * itself, the HUD and the frame. `delivery-wiring.test.tsx` rides the same
   * power trace with and without a round and holds the trainer's writes equal.
   */
  readonly delivery?: boolean | undefined;
  /**
   * Run a solo lap race against bots in the ride — #1906, ADR 0060 (epic
   * #1894): its laps, field, tier and items. Read at the press, and only for
   * a solo ride on a loop route (D-7.3, D-11.1): a ride in a room, on a route
   * that is not a loop, or running a Delivery round, runs none. Since #1971
   * a race rides the world Settings chose, as Delivery does (ADR 0060 D-10,
   * ADR 0059 D-3): stylised first (D-14 Q5), and now the realistic world
   * too, held there to `realistic-budget.ts` §`LAP_RACE_VILLAGE_DRAW_CALLS`
   * and never to the village's frozen 43 (D-10.3). A race rides without the
   * pacer a rider chose. Absent — the product — the chooser's *Ride a lap
   * race* decides (#1907), offered on a loop only. A test sets it.
   *
   * ⚠️ **Nothing of a race reaches the trainer** (ADR 0060 D-2): the race
   * reads the simulation's odometer as the rider's effort distance and writes
   * to nothing but itself, the HUD and the frame. `lap-race-wiring.test.tsx`
   * rides one power trace as an ordinary ride and as a race with items off
   * and on, and holds every grade written, and its time, equal.
   */
  readonly lapRace?: LapRaceChoice | undefined;
  /**
   * AI bots on the rider's instance — #2710, ADR 0071: the status the lap
   * race's setup offers the option from, the consent, and a race's start,
   * decisions and end (`lap-race/model-tactics-port.ts`). `main.tsx` builds it
   * over the sealed session the Connect screen keeps. Absent, there are no AI
   * bots and every race is seeded, as before #2710 (ADR 0036 D-3 (a)).
   *
   * ⚠️ **Nothing a model answers reaches the trainer** (ADR 0071 D-8.1): a
   * decision is a move from a closed list, ridden by the bots' own tactics,
   * and the race writes to nothing but itself, the HUD and the frame.
   * `lap-race-wiring.test.tsx` rides one power trace with every bot told to
   * attack and holds every grade written equal.
   */
  readonly tactics?: ModelTacticsPort | undefined;
  /** That the map host refuses this app (#5060): said once, on the HUD when a ride has the screen. */
  readonly mapNotice?: MapHostNotice | undefined;
}

type Phase = 'choosing' | 'riding' | 'paused';

/**
 * How often a paused ride asks whether the next step of the trainer's ease is
 * due — #5056. Finer than the one write a second the session allows itself, so
 * a timer that fires a moment early costs a quarter of a second, not a whole one.
 */
const PAUSE_EASE_TICK_MS = 250;

/**
 * #3131: an open-world ride's mapped town as the scene's input takes it
 * (`open-world/road.ts` §`town`), or nothing while no building is planned.
 */
function openWorldTownOf(road: OpenWorldRoad): { readonly mappedTown?: MappedTown } {
  const town = road.town();
  return town === undefined ? {} : { mappedTown: town };
}

/** Whether the instance last said AI bots are offered and this rider's consent names its model (#2710). */
function aiBotsConsented(status: TacticsStatus | undefined): boolean {
  return status?.kind === 'offered' && status.consented;
}

/**
 * The id a room's road rides under — #784: never one of the rider's own route
 * ids (those are the store's), so a ride on it is known to be the room's.
 */
function roomRouteId(roomId: string): string {
  return `room:${roomId}`;
}

/**
 * The route id a ride's recording is linked to (#4351): the card's own id,
 * unless the card is not a route — the open world, or a room's road, whose
 * `room:` id is no route's (it would be saved as the rider's route link and
 * count as a saved route ridden).
 */
export function linkedRouteId(routeId: string, onOpenWorld: boolean): string | undefined {
  return onOpenWorld || routeId.startsWith('room:') ? undefined : routeId;
}

/**
 * How long a standing trainer notice stays open before it gets out of the
 * way, in seconds of RIDE — #437.
 *
 * Long enough to read the longest of `trainer-port.ts` §`trainerRoadNotice`'s
 * four sentences twice at a handlebar's distance (about 30 words, so ~8 s at
 * an ordinary reading pace), short enough that the elevation strip and the
 * plan view are back before the first climb of any route worth riding. A
 * judgement, stated as one; the control reopens it at any time.
 */
export const STANDING_NOTICE_SECONDS = 15;

/**
 * What the ride's HUD says when the press of *Ride* could not start the
 * recording under it — #2381, the owner's ruling of 2026-11-08 (item 3).
 *
 * `GameTrainerPort.recordGameRide` answers `false` whenever the ride
 * controller's `canStartNewRide` refuses, and since round 3 (the review of
 * 4f726fde) each cause is said as itself, from `whyNotRecording`
 * (`trainer-port.ts` §`notRecordedReason`), in the Ride screen's own words for
 * that state (`RideView.tsx` §`StoppedNotice`, §`StorageNotice`):
 *
 * - `still-saving` — the ride before is stopping or its save is running.
 *   **Approved by the owner, 2026-11-08.**
 * - `not-saved` — its save failed: the Ride screen's "could not be added to
 *   your activities". ⚠️ Draft wording for the owner (round 3).
 * - `device-full` — the Ride screen's *Device full*, "no room left".
 *   ⚠️ Draft wording for the owner (round 3).
 * - `checkpoint-failed` — the Ride screen's "the last checkpoint did not save,
 *   so its final seconds are only in this tab". ⚠️ Draft (round 3).
 * - `failed` — it threw, or refused with none of those causes: no reason is
 *   claimed. **Approved by the owner, 2026-11-08.**
 */
export const RIDE_NOT_RECORDED_TEXT = {
  label: 'Not recording',
  'still-saving':
    'This ride is not being recorded, because the ride before it is not finished saving.',
  'not-saved':
    'This ride is not being recorded, because the ride before it could not be added to your activities. It is still on this device, on the Ride screen.',
  'device-full':
    'This ride is not being recorded, because this device has no room left. Free some space; the ride before it is on the Ride screen.',
  'checkpoint-failed':
    'This ride is not being recorded, because the last seconds of the ride before it did not save. They are only in this tab: do not close it.',
  failed: 'This ride is not being recorded: a recording could not be started on this device.',
} as const;

/** Why this ride's recording did not start, if it did not — #2381. @see RIDE_NOT_RECORDED_TEXT */
type NotRecordedAs = GameNotRecordedReason | 'failed';

/**
 * Starts a game ride's recording through the one way the game starts one
 * (`trainer-port.ts` §`recordGameRide`) and says why not, if not — #2381. A
 * start that fails or throws leaves the ride unrecorded, and the ride still
 * starts. #4362: a function because a realistic ride held for its first
 * frame starts its recording when it starts, not at the press.
 */
async function recordGameRideAs(trainer: GameTrainerPort): Promise<NotRecordedAs | undefined> {
  if (trainer.recordGameRide === undefined) return undefined;
  try {
    return (await trainer.recordGameRide()) ? undefined : (trainer.whyNotRecording?.() ?? 'failed');
  } catch {
    return 'failed';
  }
}

/** How the last game ride was ended, as the picker says it — #2349. */
type RideEndedAs = 'saved' | 'not-saved' | 'discarded' | 'not-deleted' | 'not-recorded';

/** What the picker says of a ride the rider just ended — #2349. ⚠️ Draft wording for the owner. */
export const RIDE_ENDED_TEXT: Readonly<Record<RideEndedAs, string>> = {
  saved:
    'Your ride is stopped and being saved to your activities. Its result is on the Ride screen.',
  'not-saved':
    'Your ride is stopped, but it could not be saved. It is still on this device, on the Ride screen.',
  discarded: 'Your ride is discarded. It was deleted from this device, and nothing was saved.',
  'not-deleted':
    'Your ride was not saved, but it could not be deleted from this device. It is still on the Ride screen.',
  'not-recorded': 'Your ride is ended. Nothing was being recorded, so there was nothing to save.',
};

/**
 * The label before it — #2349. *Discarded* and *Not deleted* are the Ride
 * screen's own (`RideView.tsx` §`StoppedNotice`), so the two surfaces say one
 * outcome one way. ⚠️ Draft wording for the owner.
 */
export const RIDE_ENDED_LABEL: Readonly<Record<RideEndedAs, string>> = {
  saved: 'Stopped',
  'not-saved': 'Not saved',
  discarded: 'Discarded',
  'not-deleted': 'Not deleted',
  'not-recorded': 'Ride ended',
};

/**
 * The screen a realistic ride waits on — #4362, the owner's ruling of
 * 2026-12-14. Drawn over the whole stage, so no world is seen until the
 * realistic one is ready (`realistic-start.ts` says how the wait runs). Its
 * sentence is a polite live region; the bar is indeterminate, because the
 * load reports no progress of its own. The way off it is offered only once
 * the wait has been long, and the wait goes on behind it. With the world
 * loaded and only the route's map data still being read, a second way is
 * offered beside it, after it in the focus order — the owner's ruling of
 * 2026-12-14 on PR #4402. The two refs are the buttons', so `GameView` can move
 * focus off the second before it goes (WCAG 2.4.3, PR #4402's review). The
 * third is the sentence's, focusable only from script, where focus goes when
 * the second was pressed: nothing there can be pressed again by a held key
 * (the review of 18d956482).
 */
function RealisticLoading({
  simpleOffered,
  sceneryOffered,
  onSimple,
  onWithoutScenery,
  simpleRef,
  sceneryRef,
  statusRef,
}: {
  readonly simpleOffered: boolean;
  readonly sceneryOffered: boolean;
  readonly onSimple: () => void;
  readonly onWithoutScenery: () => void;
  readonly simpleRef: RefObject<HTMLButtonElement | null>;
  readonly sceneryRef: RefObject<HTMLButtonElement | null>;
  readonly statusRef: RefObject<HTMLParagraphElement | null>;
}): JSX.Element {
  return (
    <div className="oyl-game__loading">
      <p role="status" tabIndex={-1} ref={statusRef}>
        {REALISTIC_LOADING_TEXT}
      </p>
      <progress aria-label={REALISTIC_LOADING_TEXT} />
      {simpleOffered ? (
        <button type="button" className="oyl-button" onClick={onSimple} ref={simpleRef}>
          {START_SIMPLE_TEXT}
        </button>
      ) : null}
      {simpleOffered && sceneryOffered ? (
        <button type="button" className="oyl-button" onClick={onWithoutScenery} ref={sceneryRef}>
          {START_WITHOUT_SCENERY_TEXT}
        </button>
      ) : null}
    </div>
  );
}

/**
 * The picker's one sentence about the ride that just ended — #2349. Live,
 * because it appears in answer to the rider's press. A way to the Ride screen
 * where that is where the ride now is: the result card of a saved ride, or a
 * ride whose delete did not go through.
 */
function RideEndedNotice({ ended }: { readonly ended: RideEndedAs }): JSX.Element {
  const toRide = ended === 'saved' || ended === 'not-saved' || ended === 'not-deleted';
  return (
    <StatusMessage
      // The save itself is still running: its outcome is the Ride screen's
      // to say (`RideView.tsx` §`StoppedNotice`), so this claims only the stop.
      tone={ended === 'not-deleted' || ended === 'not-saved' ? 'warning' : 'info'}
      label={RIDE_ENDED_LABEL[ended]}
      live
    >
      {RIDE_ENDED_TEXT[ended]}
      {toRide ? (
        <>
          {' '}
          <a href={hrefFor(routeById('ride'))}>Go to the Ride screen</a>
        </>
      ) : null}
    </StatusMessage>
  );
}

/**
 * The upright phones whose ONE notice cell cannot hold #647's *"Keep the
 * screen on"* and the road notice together — #693's review, finding N2.
 *
 * The column layout (`theme.css` §"WHERE THERE IS NO FREE CELL", 22.5 rem wide
 * and up, 47 rem tall and up) narrower than 25 rem: 360×800, 360×752 and
 * 390×844 among the viewports `ride.browser.spec.ts` measures. At the two
 * 360s the pair, open, ran up to or over the leaning rider — between 11 px
 * above and 2 px into the rider's box at 360×800, and 14 to 27 px into it at
 * 360×752, across runs in the pinned Chromium on a Mac; 6 and 31 px into it
 * on the CI runner. At 390×844 it ended 51 px above on the Mac: 1 px
 * over the 50 px clearance, with the runner's fonts measured tighter than the
 * Mac's at the 360s, so it is inside the line rather than argued over. At the
 * tablet upright and on every landscape layout the pair clears everything,
 * so there the road notice behaves exactly as it does without the refusal.
 * `ride-notices.browser.spec.ts` §"#647" measures both sides of this line, with the
 * rule taken away as the control.
 *
 * ⚠️ Those figures are for the sentence as it was. Since #693's re-review it
 * is one line there (`ride/controller.ts` §`RIDE_MAY_STOP_WITH_SCREEN_OFF`),
 * and the pair, open, ends 26 px above the rider's box at 360×800 and 1 px
 * above it at 360×752 on a Mac — clear of it, and still under the 50 px
 * clearance, so the rule stands.
 *
 * A query rather than a measurement, because what decides it is the layout
 * the stylesheet chose, and this is that layout's own condition narrowed.
 */
const ONE_NOTICE_ONLY_QUERY = '(min-width: 22.5rem) and (width < 25rem) and (min-height: 47rem)';

/**
 * #1329: what the HUD's region says once *Switch re-plans off* is pressed —
 * the Ride screen's own answer, under the re-plan lines' label, as the
 * region says a waiting move's sentence (`replan-text.ts`).
 */
const REPLANS_OFF_SAID = `${REPLAN_LABEL}: ${REPLANS_OFF}`;

/** What there is to watch with no trainer port: nothing, and nothing to stop. */
function watchNothing(): () => void {
  return () => undefined;
}

/**
 * The recorder's moving time, kept current — #1111's review.
 *
 * ⚠️ **Subscribed, not only read during render**, for {@link useOneNoticeOnly}'s
 * reason. A running game re-renders on every frame, but a PAUSED one does not
 * — and until #2656 the game's *Pause* did not pause the RECORDING
 * (`trainer-port.ts` §`GameTrainerPort.rideMovingSeconds`), so a figure read
 * only on the tick's render froze at the press while the recorder went on
 * counting. It still goes on counting through a pause the game did not make,
 * and *Elapsed* through every pause. The
 * controller tells its subscribers on every tick of the ride's clock
 * (`ride/controller.ts` §`tick`), and `useSyncExternalStore` re-renders only
 * when the figure has changed. It is still read on every other render, so a
 * frame never shows an older figure than the recorder holds.
 */
function useRideMovingSeconds(trainer: GameTrainerPort | undefined): number | undefined {
  const watch = useCallback(
    (listener: () => void) => trainer?.watchRide(listener) ?? watchNothing(),
    [trainer],
  );
  const read = useCallback(() => trainer?.rideMovingSeconds(), [trainer]);
  return useSyncExternalStore(watch, read);
}

/**
 * The recorder's ELAPSED time, kept current — #2072. Subscribed for
 * {@link useRideMovingSeconds}'s reason: a paused game does not re-render, and
 * the elapsed time goes on counting through every pause, the game's and the
 * recording's alike. Still the recorder's figure: never the simulation's
 * `elapsed`.
 */
function useRideElapsedSeconds(trainer: GameTrainerPort | undefined): number | undefined {
  const watch = useCallback(
    (listener: () => void) => trainer?.watchRide(listener) ?? watchNothing(),
    [trainer],
  );
  const read = useCallback(() => trainer?.rideElapsedSeconds?.(), [trainer]);
  return useSyncExternalStore(watch, read);
}

/**
 * The moving time of the lap in progress, kept current — #1312. The
 * recorder's figure, subscribed for {@link useRideMovingSeconds}'s reason:
 * the lap's clock is the recording's, and a paused game holds it only when
 * its *Pause* paused the recording too (#2656), which a recording already
 * paused, or woken from an auto-pause, it did not.
 */
function useRideLapSeconds(trainer: GameTrainerPort | undefined): number | undefined {
  const watch = useCallback(
    (listener: () => void) => trainer?.watchRide(listener) ?? watchNothing(),
    [trainer],
  );
  const read = useCallback(() => trainer?.rideLapSeconds?.(), [trainer]);
  return useSyncExternalStore(watch, read);
}

/**
 * The average power of the lap in progress, kept current — #2263, the lap
 * splits' *Now* row. The recorder's figure, subscribed for
 * {@link useRideLapSeconds}'s reason.
 */
function useRideLapAveragePower(trainer: GameTrainerPort | undefined): Watts | undefined {
  const watch = useCallback(
    (listener: () => void) => trainer?.watchRide(listener) ?? watchNothing(),
    [trainer],
  );
  const read = useCallback(() => trainer?.rideLapAveragePower?.(), [trainer]);
  return useSyncExternalStore(watch, read);
}

/**
 * The rider's own threshold heart rate, read once as the game opens — #2760,
 * for the AI pacer's heart-rate zone. `undefined` while it is read and when
 * none is set: the zone is then left out. @see GamePort.ownThresholdHeartRate
 */
function useOwnThresholdHeartRate(port: GamePort | undefined): BeatsPerMinute | undefined {
  const [threshold, setThreshold] = useState<BeatsPerMinute | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void port
      ?.ownThresholdHeartRate?.()
      .then((found) => {
        if (live) setThreshold(found);
      })
      .catch(() => {
        // A store that cannot be read leaves no threshold, and so no zone.
      });
    return () => {
      live = false;
    };
  }, [port]);
  return threshold;
}

/**
 * The rider's own solo pace, read once as the game opens — #3423, for the
 * group ride's suggested speed. `undefined` while it is read, when too few
 * rides count, and when the store cannot be read: each suggests nothing.
 */
function useGroupRideSoloPace(port: GamePort | undefined): number | undefined {
  const [pace, setPace] = useState<number | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void port?.groupRideSuggest
      ?.soloPace()
      .then((found) => {
        if (live) setPace(found);
      })
      .catch(() => {
        // A store that cannot be read suggests nothing: the default stays.
      });
    return () => {
      live = false;
    };
  }, [port]);
  return pace;
}

/**
 * The rider's riding streak, read once as the game opens — #2388. `undefined`
 * while it is read, with no port to read it, and when the read fails: no
 * streak notice is the answer to all three. @see GamePort.rideStreak
 */
function useRideStreak(port: GamePort | undefined): number | undefined {
  const [weeks, setWeeks] = useState<number | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void port
      ?.rideStreak?.()
      .then((found) => {
        if (live) setWeeks(found);
      })
      .catch(() => {
        // A store that cannot be read gives no streak, and so no notice.
      });
    return () => {
      live = false;
    };
  }, [port]);
  return weeks;
}

/**
 * The rider's own threshold power, read once as the game opens — #2077.
 * `undefined` while it is read and when none is set: the zone indicator's
 * answer to both is not to be drawn. @see GamePort.ownThresholdPower
 */
function useOwnThresholdPower(port: GamePort | undefined): Watts | undefined {
  const [threshold, setThreshold] = useState<Watts | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void port
      ?.ownThresholdPower?.()
      .then((found) => {
        if (live) setThreshold(found);
      })
      .catch(() => {
        // A store that cannot be read leaves no threshold, and so no zone
        // indicator: there is nothing else the HUD could say a rider could act on.
      });
    return () => {
      live = false;
    };
  }, [port]);
  return threshold;
}

/**
 * The recorder's time in each power zone of the rider's threshold, kept
 * current — #2077. Subscribed for {@link useRideMovingSeconds}'s reason; the
 * port hands back the same object until the recording moves on.
 */
function useRidePowerZoneTime(
  trainer: GameTrainerPort | undefined,
  threshold: Watts | undefined,
): TimeInZones | undefined {
  const watch = useCallback(
    (listener: () => void) => trainer?.watchRide(listener) ?? watchNothing(),
    [trainer],
  );
  const read = useCallback(
    () => (threshold === undefined ? undefined : trainer?.ridePowerZoneTime?.(threshold)),
    [trainer, threshold],
  );
  return useSyncExternalStore(watch, read);
}

/**
 * The ride so far — distance, climb and average power — kept current: #2076.
 * The recorder's figures (`recording/totals.ts` §`rideTotals`), subscribed for
 * {@link useRideMovingSeconds}'s reason. The port hands back the same object
 * until the recording moves on, as `useSyncExternalStore` requires.
 */
function useRideTotals(trainer: GameTrainerPort | undefined): RideTotals | undefined {
  const watch = useCallback(
    (listener: () => void) => trainer?.watchRide(listener) ?? watchNothing(),
    [trainer],
  );
  const read = useCallback(() => trainer?.rideTotals?.(), [trainer]);
  return useSyncExternalStore(watch, read);
}

/**
 * Whether the recording under the ride is paused, kept current — #1360's
 * review (N1). Subscribed for {@link useRideMovingSeconds}'s reason: the
 * rider's Pause and Resume are the Ride screen's, and the game must see them
 * whatever its own loop is doing.
 */
function useRecordingPaused(trainer: GameTrainerPort | undefined): boolean {
  const watch = useCallback(
    (listener: () => void) => trainer?.watchRide(listener) ?? watchNothing(),
    [trainer],
  );
  const read = useCallback(() => trainer?.recordingPaused?.() ?? false, [trainer]);
  return useSyncExternalStore(watch, read);
}

/** `state` as the HUD shows a rider who is `standing` with a held group: at no speed. */
function standingStill(state: GameState, standing: boolean): GameState {
  return standing ? { ...state, ride: { ...state.ride, speed: metresPerSecond(0) } } : state;
}

/**
 * Whether a solo ride's rider stands still on this frame — #3693, the owner's
 * ruling of 2026-12-03: "pause means pause everywhere". The time is passed
 * with nobody riding it (`simulation.ts` §`skipTo`), as a group ride's is
 * (#3621), and nothing that steps with the rider — a pacer, a lap race's
 * bots, a delivery round — steps either.
 *
 * Under the recorder's automatic pause, which pedalling ends; and under the
 * rider's own pause only while a resume pressed on this screen has not
 * answered (`resuming`), the frames between the HUD's *Resume* and the
 * recording's, so the first frame after *Resume* is where the *Pause* left
 * the rider. ⚠️ **Not a pause the rider made on the Ride screen before the
 * game**: a solo ride offers no notice that resumes one, as a group ride's
 * does, so a rider held under it could not ride on. That ride rides on as it
 * did, and its *Moving* stays still.
 *
 * #4084's review: ⚠️ **never a rider producing power under the auto-pause.**
 * Until #4101 the recorder counted only speed and cadence as movement, so a
 * rider whose only sensor is a power meter was auto-paused ten seconds in and
 * never woken; held, they would stand for ever at full power. A live reading
 * above nought rides on, as every ride did before #3693 — and since #4101 the
 * recorder draws the same line (`recording/channels.ts`
 * §`MOVEMENT_POWER_THRESHOLD_WATTS`), so that rider's *Moving* runs too.
 *
 * And the resume's hold ends with the rider's own pause, not only when the
 * resume answers: the controller leaves the pause before its checkpoint
 * write (`ride/controller.ts` §`resume`), and a write that never answers
 * must not hold the rider for ever. A resume that fails clears `resuming`,
 * and the rider rides on under the pause the recording kept, as above.
 *
 * Read by the loop from the port and by the HUD from its hooks, with the
 * room and the group excluded here for both: a group ride stands as #3621
 * holds it, and a room's clock is the room's (ADR 0038 D-4).
 */
function soloRideStands(
  ride: { readonly group: unknown; readonly room: unknown },
  pause: { readonly paused: boolean; readonly byRider: boolean; readonly resuming: boolean },
  rider: GameSensors['rider'],
): boolean {
  if (ride.group !== undefined || ride.room !== undefined || !pause.paused) return false;
  // A known limit (#4084's second review): a resume that never answers leaves
  // `resuming` true for the rest of the ride, so a later auto-pause holds no
  // one. That is how every solo ride rode before #3693, so not a regression.
  if (pause.resuming) return pause.byRider;
  return !pause.byRider && !(rider.live && (rider.power as number) > 0);
}

/**
 * Whether that pause is the rider's own, kept current as
 * {@link useRecordingPaused} is — #3621. @see GameTrainerPort.recordingPausedByRider
 */
function useRecordingPausedByRider(trainer: GameTrainerPort | undefined): boolean {
  const watch = useCallback(
    (listener: () => void) => trainer?.watchRide(listener) ?? watchNothing(),
    [trainer],
  );
  const read = useCallback(() => trainer?.recordingPausedByRider?.() ?? false, [trainer]);
  return useSyncExternalStore(watch, read);
}

/**
 * Whether this window is one {@link ONE_NOTICE_ONLY_QUERY} names, kept current — #693's re-review.
 *
 * ⚠️ **Subscribed, not read during render.** A running ride re-renders on
 * every frame, but a PAUSED one does not, so a rider who paused and turned a
 * tablet-width window into a 360 px upright phone kept the road notice open
 * beside the refusal until the ride resumed — the pair this rule exists to
 * keep off the rider. The `change` event re-renders the HUD by itself.
 */
function useOneNoticeOnly(): boolean {
  return useMediaMatch(ONE_NOTICE_ONLY_QUERY);
}

/**
 * Whether this window is a phone's — #2381, the owner's ruling of 2026-11-08
 * on PR #2390's round 3: *"the road notice gives way to Not recording only
 * where space is short (phones). On a tablet both notices show."* A phone is
 * a window whose shorter side is 30 rem (480 px) or less, the line the
 * browser gate draws between its phone and tablet viewports
 * (`ride-stage.ts` §`TABLET_VIEWPORTS`); both of a phone's layouts, corners
 * on its side and column upright, have no free cell for a second notice
 * (`theme.css` §"WHERE THERE IS NO FREE CELL").
 */
const SHORT_OF_SPACE_QUERY = '(max-width: 30rem), (max-height: 30rem)';

/** {@link SHORT_OF_SPACE_QUERY}, kept current, for {@link useOneNoticeOnly}'s reason. */
function useShortOfSpace(): boolean {
  return useMediaMatch(SHORT_OF_SPACE_QUERY);
}

/**
 * A media query's answer, subscribed rather than read during render — #693's
 * re-review, for {@link useOneNoticeOnly}. `false` with no `matchMedia`.
 */
function useMediaMatch(query: string): boolean {
  const [matches, setMatches] = useState(
    () => typeof window.matchMedia === 'function' && window.matchMedia(query).matches,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const list = window.matchMedia(query);
    const changed = (): void => {
      setMatches(list.matches);
    };
    // A change between the first render and this effect is not missed.
    changed();
    list.addEventListener('change', changed);
    return () => {
      list.removeEventListener('change', changed);
    };
  }, [query]);
  return matches;
}

/** A ride on the stylised ladder, at its top — every ride that did not choose realism. */
const STYLISED_START: WorldQualityState = { realistic: false, quality: INITIAL_QUALITY };

/** The town's loading sentence (#2392), as `announce.ts` holds it while it waits for the window. */
function isTownLoadingEvent(event: AnnouncementEvent): boolean {
  return event.kind === 'delivery-round-over' && event.text === TOWN_LOADING_TEXT;
}

/** Begin the Delivery round a ride is waiting to begin, once: `GameScreen`'s `deliveryWaitingRef` (#2392). */
function beginWaitingRound(waiting: { current: (() => void) | undefined }): void {
  const begin = waiting.current;
  waiting.current = undefined;
  begin?.();
}

/** Whether a rung draws the ground cover beside the road, and so whether a frame plans it (#4642). */
function drawsGroundCover(rung: QualitySettings): boolean {
  return rung.world === 'realistic' && rung.scenery.groundCover;
}

/** Whether a rung draws the cars driving on the road: it draws people, and the parked cars (#4554). */
function drawsMovingCars(rung: QualitySettings): boolean {
  return rung.world === 'realistic' && rung.people > 0 && rung.scenery.parkedCars;
}

/**
 * The settings a ride draws with — #475. On the realistic ladder,
 * `quality.ts` §`worldRung`; on the stylised one, `rungFor` as before, which is
 * where the rider shadow map lives. ONE function for the view's first rung,
 * every rung change and the swap once the realistic world has loaded, so the
 * three cannot disagree about which world a ride is in.
 *
 * #3358: and with the device's render-scale ceiling applied on every one of
 * them, so a measurement at 0.83 is 0.83 from the first frame to the last.
 * `quality.ts` §`RENDER_SCALE_STORAGE_KEY`.
 *
 * #4638: and with the device's starting edge smoothing, under that ceiling.
 * `quality.ts` §`deviceRung`.
 */
function rungOf(
  world: WorldQualityState,
  shadowMap: boolean,
  renderScaleCap: number | undefined,
  edgeSmoothing: EdgeSmoothing,
): QualitySettings {
  return deviceRung(
    world.realistic ? worldRung(world) : rungFor(world.quality.level, shadowMap),
    edgeSmoothing,
    renderScaleCap,
  );
}

/**
 * How long the rider's choice of route must settle before `GameView` builds
 * its drawn path (`drawn-line.ts`), in milliseconds: **250** — #2422's review.
 * Chosen: long enough that stepping through the picker builds nothing, short
 * enough that it is built before a rider who has chosen reaches Ride.
 */
export const DRAWN_LINE_WARM_DELAY_MS = 250;

/**
 * How long the HUD's panels, read off the page as boxes, are kept for the
 * markers at the world's edge to stay clear of, in milliseconds: **500** —
 * #2755. Chosen: a panel moves only when the layout changes, and a read a
 * frame would be a layout read every frame on the tablet; a changed size of
 * the world reads them again at once.
 */
const HUD_BOXES_MS = 500;

/**
 * Whether a ride on `route`, started from the chooser with these choices,
 * reads the route's drawn path (`drawn-line.ts`) — #2470. The chooser
 * builds the path only for such a ride. A built-in level is always a
 * Delivery round and a built-in circuit always a lap race; a lap race on a
 * loop ridden outside a room is drawn beside the road, where the game's own
 * events meet the rider (`scene.ts` §`easingLine`). A Delivery round's rider
 * is too, but since #4554 its traffic is planned on the path when it begins
 * (`scene.ts` §`trafficRoadOf`), which may be mid-ride, as a town loads.
 * This decides as `begin` does with its `deliveryWanted` and `raceChoice`.
 *
 * ⚠️ **A ride in a room is still warmed.** A group ride is drawn along the
 * path. A room's lap race is known only from the room, once the rider has
 * joined it. And the chooser builds the PICKED route, which a rider in a
 * room rides alone (`begin`'s `roomId`).
 */
export function readsDrawnPath(
  route: RidableRoute,
  choice: {
    readonly delivery: boolean;
    readonly lapRace: LapRaceChoice | undefined;
    readonly roomId: string | undefined;
  },
): boolean {
  if (isLevelRouteId(route.id) || choice.delivery) return true;
  if (isCircuitRouteId(route.id)) return false;
  return !(
    choice.lapRace !== undefined &&
    route.profile.loop &&
    choice.roomId === undefined &&
    lapRaceChoiceRaceable(choice.lapRace)
  );
}

/**
 * The road a ride reads its profile from — #2982. @see GameStage's
 * `rideRoadRef`. `follower` is an open-world ride's road, and absent on every
 * other ride, whose profile and origin are fixed for it.
 */
interface RideRoad extends Pick<OpenWorldRoadView, 'profile' | 'origin'> {
  readonly follower?: OpenWorldRoad | undefined;
}

/**
 * What the end-of-ride question says after its label — #2381: with no
 * recording under the ride, nothing is saved or deleted.
 */
function endQuestionSentence(trainer: GameTrainerPort | undefined): string {
  const under = trainer?.rideRecording?.();
  return under === undefined
    ? END_RIDE_TEXT.askNotRecorded
    : under.savable
      ? END_RIDE_TEXT.ask
      : END_RIDE_TEXT.askNothingRecorded;
}

/** Before any ride: no profile has been read, and nothing reads this one. */
const NO_RIDE_ROAD: RideRoad = {
  profile: {
    loop: false,
    resolution: metres(10),
    totalDistance: metres(0),
    totalAscent: metres(0),
    totalDescent: metres(0),
    elevations: [],
    grades: [],
    positions: [],
  },
  origin: 0,
};

/**
 * The game screen — and, when the fragment asks for one (#1992), the same
 * screen ridden by a simulated rider: `simulated-rider.ts` says how it is
 * asked for. Keyed on the choice, so changing it is a new screen and a ride
 * in progress is never switched between a real rider and a simulated one.
 */
export function GameView(props: GameViewProps): JSX.Element {
  // PR #2113's ruling: the picker's *Preview without a trainer*, which asks
  // for the same simulated ride as the address switch, for one route.
  const [preview, setPreview] = useState<PreviewAsked | undefined>(undefined);
  // The route a preview rode, chosen again on the picker it returns to.
  const [returnTo, setReturnTo] = useState<string | undefined>(undefined);
  // #4008: why the last preview handed the picker back without starting, said
  // beside its button there. `undefined` after a preview that rode.
  const [previewRefused, setPreviewRefused] = useState<string | undefined>(undefined);
  const fromHash =
    simulatedRiderFromHash(globalThis.location.hash) ??
    capturedRiderFromHash(globalThis.location.hash);
  const simulated = preview?.rider ?? fromHash;
  const onPreview = useCallback((asked: PreviewAsked) => {
    setReturnTo(asked.routeId);
    setPreviewRefused(undefined);
    setPreview(asked);
  }, []);
  const onPreviewEnd = useCallback((refused?: string) => {
    setPreviewRefused(refused);
    setPreview(undefined);
  }, []);
  // #2896: the open-world start, taken ONCE for this screen — here rather than
  // in `GameScreen`, which a preview remounts, and in an initialiser, which
  // React's StrictMode runs twice and keeps the first answer of.
  // #3154: or, on a free-ride capture, the start its command named.
  const [openWorldStart] = useState(
    () => props.port?.openWorld?.take() ?? captureOpenWorldStart(globalThis.location.hash),
  );
  return (
    <GameScreen
      // ⚠️ A preview is a NEW screen, mounted with no trainer port, room or
      // rooms from its first render (`useSimulatedRide`), and ending it mounts
      // a new ordinary one: the screen that held the trainer never rides it.
      key={
        preview === undefined
          ? simulatedRiderKey(simulated)
          : `preview:${simulatedRiderKey(preview.rider)}:${preview.routeId}`
      }
      given={props}
      asked={simulated}
      openWorldStart={openWorldStart}
      preview={preview}
      previewRefused={previewRefused}
      returnTo={returnTo}
      // Offered only on an ordinary screen: the address switch already
      // rides every press of *Ride* simulated.
      onPreview={simulated === undefined ? onPreview : undefined}
      onPreviewEnd={onPreviewEnd}
    />
  );
}

/** How wide the world is for its height; 16 to 9 where nothing has measured it. */
function worldAspect(
  size: { readonly width: number; readonly height: number } | undefined,
): number {
  return size === undefined || !(size.width > 0 && size.height > 0)
    ? REFERENCE_ASPECT
    : size.width / size.height;
}

/** #3152: the capture scene's rider, when the fragment names a scene. @see captureSceneFromHash */
function capturedRiderFromHash(hash: string): SimulatedRider | undefined {
  const scene = captureSceneFromHash(hash);
  return scene === undefined ? undefined : captureRider(scene);
}

/** What the picker's *Preview without a trainer* asked for — PR #2113. */
interface PreviewAsked {
  readonly rider: SimulatedRider;
  readonly routeId: string;
  readonly position: RidingPosition;
  /**
   * The corridor the picker had ready for the route at the press — the
   * tablet check on PR #3261. The preview's screen is a new one, which reads
   * the corridor again, and it starts as soon as its routes are read: long
   * before that read ends, so with nothing handed over a preview rode with no
   * map data at all (no mapped buildings, no street names). As an ordinary
   * press does (ADR 0054 D-2.4), it starts with what was ready when it was pressed.
   */
  readonly corridor?: CorridorState | undefined;
}

/** The picker's corridor read, and what stops it. */
interface PickerRead {
  readonly read: CorridorRead;
  readonly controller: AbortController;
}

/** A read that was still running when its ride started — #4408, ADR 0116. */
interface LateRead extends PickerRead {
  /** The read is answered with a corridor: the ride takes it up once it is planned. */
  readonly takeUp: (corridor: WorldCorridor) => void;
}

/** The clock a ride runs on when none is injected. */
function performanceNow(): number {
  return performance.now();
}

/**
 * What a ride's frames are timed by when no clock is injected: the animation
 * frame's own timestamp — #4955. `performance.now()` read inside the callback
 * moves by several milliseconds from one to the next, and under a cap that
 * wobble drew frames one and three refreshes apart (`frame-pacer.ts` "Even
 * spacing"). A module-level function so its identity is the same on every
 * render (#2379): `frameNow` is a dependency of the ride effect.
 */
function animationFrameTime(frameAt: number): number {
  return frameAt;
}

/**
 * What a simulated ride is given in place of the shell's props — #1992.
 *
 * ⚠️ **No trainer port, no room and no rooms, and no Delivery round**, and
 * that is the whole of the mode's safety and its "no fake records". The
 * trainer port is the game's only way to a trainer AND to the recording
 * (`trainer-port.ts` §`recordGameRide`, §`gameRideEnded`, §`courseLine`), so
 * without it nothing is written to a machine and nothing reaches the store,
 * an export or sync; without the room ports nothing is posted to a room; and
 * a round would keep the week's counts on this device (`delivery-progress.ts`).
 * #4937: a capture scene's own room is a script in the page that posts nothing
 * and is held nowhere (`capture-room.ts`), and only the capture build has one.
 * The sensors are the simulated rider's — #3210: its power and its invented
 * cadence and heart rate, which by the same absence reach no recording — or a
 * capture's script, and the clock runs at its speed-up.
 */
function useSimulatedRide(
  given: GameViewProps,
  simulated: SimulatedRider | undefined,
  sensors: { read(nowMs: number): GameSensors } | undefined,
): GameViewProps {
  const givenNow = given.now;
  const now = useMemo(
    () =>
      simulated === undefined
        ? givenNow
        : simulatedClock(givenNow ?? performanceNow, simulated.speedup),
    [givenNow, simulated],
  );
  const givenPort = given.port;
  const port = useMemo((): GamePort | undefined => {
    if (simulated === undefined || givenPort === undefined || sensors === undefined) {
      return givenPort;
    }
    // #3152: a capture's readings follow its script on the ride's own clock;
    // #3210: the simulated rider's invented ones follow its body on it.
    const read = now ?? performanceNow;
    return { ...givenPort, readSensors: () => sensors.read(read()) };
  }, [givenPort, simulated, sensors, now]);
  const scripted = useMemo(
    () =>
      captureRoom(
        simulated?.capture,
        // #4962: a scene on a built-in route has its room there too.
        async () => {
          const wanted = simulated?.capture?.route?.id;
          if (wanted === undefined) return (await givenPort?.listRoutes()) ?? [];
          const cards = (await givenPort?.listPresets?.()) ?? [];
          return cards.map((card) => card.route).filter((route) => route.id === wanted);
        },
        now ?? performanceNow,
      ),
    [givenPort, simulated, now],
  );
  if (simulated === undefined) return given;
  return {
    ...given,
    port,
    now,
    // ⚠️ #2379: `animationFrameTime`, not an arrow written here. This is a
    // dependency of the ride effect, and an arrow made on every render re-ran
    // that effect on every render of the screen — a loader call (every scenery
    // model again) cancelled before its view was made, so no frame was drawn.
    frameNow: givenNow ?? animationFrameTime,
    trainer: undefined,
    room: scripted?.room,
    roomId: undefined,
    madeTheRoom: undefined,
    rooms: scripted?.rooms,
    delivery: false,
    // #3153: a capture scene's race, on the built-in circuit it opens on.
    ...(simulated.capture?.lapRace === undefined ? {} : { lapRace: simulated.capture.lapRace }),
  };
}

function GameScreen({
  given,
  asked,
  openWorldStart,
  preview,
  previewRefused,
  returnTo,
  onPreview,
  onPreviewEnd,
}: {
  readonly given: GameViewProps;
  readonly asked: SimulatedRider | undefined;
  /** #2896: where an open-world ride starts, when the picker handed one over. */
  readonly openWorldStart: OpenWorldStart | undefined;
  /** A preview to ride on mount, then hand back with {@link onPreviewEnd}. */
  readonly preview: PreviewAsked | undefined;
  /** #4008: why the last preview did not start, for the picker it handed back. */
  readonly previewRefused: string | undefined;
  readonly returnTo: string | undefined;
  readonly onPreview: ((asked: PreviewAsked) => void) | undefined;
  /** Hands the picker back; with a reason when the preview never started (#4008). */
  readonly onPreviewEnd: (refused?: string) => void;
}): JSX.Element {
  // #1780: rooms are held on an instance, which the iOS app does not offer yet.
  const offered = useOffered();
  // #1992: held for this screen's life — the key above makes a new screen of a new choice.
  const [simulated] = useState(asked);
  const captureScene = simulated?.capture;
  // #3153: a capture scene's workout, its trainer held at the ERG target.
  const [captureWorkout] = useState(() =>
    captureScene?.workout === undefined ? undefined : new CaptureWorkout(captureScene.workout),
  );
  // #3152: a capture's scripted sensors, held for the screen as the rider is.
  // #3153: on a workout, the power is what its trainer holds.
  const [captureSensors] = useState(() =>
    captureScene === undefined
      ? undefined
      : new CaptureSensors(
          captureScene,
          captureWorkout === undefined ? undefined : (second) => captureWorkout.heldWatts(second),
        ),
  );
  /**
   * #3153: where the game keeps the rider's own game state — Delivery's week,
   * the levels finished and both assist settings: the device's, or on a
   * capture an empty store in memory (`capture-scene.ts` §`captureStorage`),
   * so a capture reads none of a rider's and writes none.
   */
  const [keptStorage] = useState<() => PreferenceStorage | undefined>(() => {
    if (captureScene === undefined) return deviceStorage;
    const store = captureStorage();
    return () => store;
  });
  // #3210: on any other simulated ride, its invented cadence and heart rate,
  // held for the screen as the rider is.
  const [inventedSensors] = useState(() =>
    simulated === undefined || captureScene !== undefined
      ? undefined
      : new SimulatedRiderSensors(simulated),
  );
  const props = useSimulatedRide(given, simulated, captureSensors ?? inventedSensors);
  // ⚠️ Read here rather than inside `WindControls`, because `windChoice` is a
  // pure function and has to be called where its answer can be handed to both
  // the control that shows the refusal and the button the refusal blocks.
  const units = useUnits();
  const [routes, setRoutes] = useState<readonly RidableRoute[] | undefined>(undefined);
  /**
   * The app's built-in lap-race circuits — #2293, ADR 0064: `GamePort.listCircuits`,
   * read with the routes. Never in {@link routes}, which are the rider's own:
   * since #4590 (ADR 0115) the room panel is handed them beside those
   * ({@link roomCourses}).
   */
  const [circuits, setCircuits] = useState<readonly RidableRoute[]>([]);
  /**
   * The app's built-in preset routes — #4335, ADR 0112: `GamePort.listPresets`,
   * read with the routes. Never in {@link routes}, for the circuits' reason;
   * the room panel is handed them too ({@link roomCourses}).
   */
  const [presetsListed, setPresets] = useState<readonly PresetCard[]>([]);
  // In the shell's room the chooser offers none: its cards are ridden alone,
  // and this list is the only way a preset's own card reaches `begin`. A
  // room on a preset is made on the room panel (#4590, ADR 0115) and ridden
  // as `room:<id>`.
  const presets = useMemo(
    () => (props.roomId === undefined ? presetsListed : []),
    [props.roomId, presetsListed],
  );
  const presetRoutes = useMemo(() => presets.map((card) => card.route), [presets]);
  /**
   * #4590, ADR 0115: the built-in courses the room panel offers after the
   * rider's own routes, grouped as the chooser groups them — the circuits,
   * then the presets, flat or rolling before climbs, each trainer segment
   * after its whole route. A Delivery level's road is not among them (D-6).
   */
  const roomCourses = useMemo(
    (): RoomBuiltInCourses => ({
      credit: OSM_ATTRIBUTION,
      groups: [
        { label: BUILT_IN_CIRCUITS_TEXT.heading, routes: circuits },
        ...(
          [
            ['flat-or-rolling', PRESET_ROUTES_TEXT.flat],
            ['climb', PRESET_ROUTES_TEXT.climbs],
          ] as const
        ).map(([group, label]) => ({
          label: `${PRESET_ROUTES_TEXT.heading}: ${label}`,
          routes: presetsListed.filter((card) => card.group === group).map((card) => card.route),
        })),
      ],
    }),
    [circuits, presetsListed],
  );
  const [chosen, setChosen] = useState<RidableRoute | undefined>(undefined);
  /**
   * #2896: the open-world ride, while its start is read and once it is a
   * card — never in {@link routes}, so it is never a room's course — or why
   * it could not begin. `undefined` when the picker handed no start over.
   */
  const [openWorld, setOpenWorld] = useState<
    | { readonly kind: 'reading' }
    | { readonly kind: 'ready'; readonly route: RidableRoute }
    | { readonly kind: 'refused'; readonly refusal: OpenWorldRefusal }
    | undefined
  >(openWorldStart === undefined ? undefined : { kind: 'reading' });
  /** #2896: the open-world session under way, for `teardown` to stop when the ride ends. */
  const openWorldSessionRef = useRef<OpenWorldSession | undefined>(undefined);
  /** #2982: the ready session's road, a new one for each ride on its card. */
  const openWorldRoadRef = useRef<(() => OpenWorldRoad) | undefined>(undefined);
  /**
   * #2982: the road this ride reads its profile from, and the ride distance
   * of that profile's distance zero. On every ride but an open-world one it
   * is the chosen route at 0 for the whole ride; on an open-world ride it is
   * the rolling route's view, which the loop follows (`open-world/road.ts`)
   * and hands to the simulation, the trainer's grade, the scene and the HUD
   * on one frame. The state is the HUD's copy of it.
   */
  const rideRoadRef = useRef<RideRoad>(NO_RIDE_ROAD);
  const [rideRoad, setRideRoad] = useState<RideRoad | undefined>(undefined);
  /**
   * #2899: that the open-world road's heights are not known where the rider
   * is (ADR 0087 D-7). The ref is what the frame loop compares, so the state
   * is set on a change and not on every frame.
   */
  const heightsUnknownRef = useRef(false);
  const [heightsUnknown, setHeightsUnknown] = useState(false);
  /**
   * #3013: an open-world ride's junction choice (#2897, ADR 0088), over the
   * rolling route its road follows, and what its prompt has said (#2898).
   * The HUD is handed its prompt and its press; a press changes which way the
   * rolling route takes and nothing else, and the loop's next follow hands
   * the new view on. `undefined` on every other ride.
   */
  const junctionRef = useRef<JunctionChoice | undefined>(undefined);
  const junctionSaidRef = useRef<JunctionAnnounced>(NO_JUNCTION_ANNOUNCED);
  /** #3013: a junction press, so the prompt draws the way it took without waiting for a frame. */
  const [, setJunctionPresses] = useState(0);
  // #940: which card is chosen. `undefined` is the first route — `StageChooser.tsx`.
  // #1010: Home's "next up" opens the game on the route it offered
  // (`shell/routes.ts` §`hrefForGameRoute`); read once, on mount.
  const [picked, setPicked] = useState<string | undefined>(
    () => returnTo ?? gameRouteFromHash(globalThis.location.hash),
  );
  const [withGhost, setWithGhost] = useState(false);
  // #331: another rider's ghost, which REPLACES the rider's own — one ghost at
  // a time (ADR 0021 D-4.1) — so turning either on turns the other off.
  const [withRiderGhost, setWithRiderGhost] = useState(false);
  const [riderGhostProblem, setRiderGhostProblem] = useState<string | undefined>(undefined);
  const chooseOwnGhost = useCallback((value: boolean) => {
    setWithGhost(value);
    if (value) setWithRiderGhost(false);
  }, []);
  const chooseRiderGhost = useCallback((value: boolean) => {
    setWithRiderGhost(value);
    setRiderGhostProblem(undefined);
    if (value) setWithGhost(false);
  }, []);
  // #2292: a course chosen on a game's course picker (the Games tab) opens
  // this setup with that game's switch on (`shell/routes.ts`
  // §`hrefForGamePlay`). Read once, on mount, as the route is; the switch is
  // the rider's from then on, so switching it off is a ride with no game.
  const [played] = useState(() => gamePlayFromHash(globalThis.location.hash));
  /**
   * #5057: whether the chooser opens with the pacer, with the group, or with
   * neither, from what this device kept of each. A course opened for a game
   * opens with neither.
   */
  const [startsWith] = useState(() =>
    played === undefined
      ? companyKept(
          readPacerKept(keptStorage()).on,
          readGroupRideKept(keptStorage()).on,
          groupRideUnavailable(
            props.trainer?.readTrainer().kind === 'workout',
            readSoloDraftChoice(deviceStorage()),
          ) === undefined,
        )
      : undefined,
  );
  // #3153: a capture scene's pacer is on from the first render.
  // #5057: and otherwise the pacer is as this device last kept it.
  const [pacerKept, setPacerKept] = useState(() => ({
    ...readPacerKept(keptStorage()),
    on: startsWith === 'pacer',
    ...(captureScene?.pacer === undefined
      ? {}
      : { on: true, intensity: String(captureScene.pacer.wattsPerKilogram) }),
  }));
  const pacerKeptRef = useRef(pacerKept);
  const { on: withPacer, intensity } = pacerKept;
  /** Change the pacer's switch or its box, and keep it on the device. */
  const changePacer = useCallback(
    (change: { readonly on?: boolean; readonly intensity?: string }) => {
      const next = { ...pacerKeptRef.current, ...change };
      pacerKeptRef.current = next;
      setPacerKept(next);
      writePacerKept(keptStorage(), next);
    },
    [keptStorage],
  );
  const setIntensity = useCallback(
    (typed: string) => {
      changePacer({ intensity: typed });
    },
    [changePacer],
  );
  /**
   * The AI pacer — #2712: whether the rider switched it on, and what the
   * instance last said of it for this rider. Read by {@link begin} through the
   * ref, at the press. Per ride, unlike the pacer, which the device keeps
   * (#5057): this switch asks the rider's instance for something.
   */
  const [withAiPacer, setWithAiPacer] = useState(false);
  const [aiPacerStatus, setAiPacerStatus] = useState<PacerStatus | 'asking' | undefined>();
  const aiPacerRef = useRef<{ readonly wanted: boolean; readonly status: typeof aiPacerStatus }>({
    wanted: false,
    status: undefined,
  });
  aiPacerRef.current = { wanted: withAiPacer, status: aiPacerStatus };
  /**
   * Whether the rider takes a draft on the next ride — #2967: *Your ride*'s
   * *Draft*, remembered on this device. Read by {@link begin} through the
   * ref, at the press. @see rider-draft-preference.ts
   */
  const [withDraft, setWithDraft] = useState(() => readRiderDraftChoice(deviceStorage()));
  const withDraftRef = useRef(withDraft);
  withDraftRef.current = withDraft;
  const chooseDraft = useCallback((value: boolean) => {
    setWithDraft(value);
    // A device that refuses to keep it still rides this choice: it is the state.
    writeRiderDraftChoice(deviceStorage(), value);
  }, []);
  /** The AI pacer of the ride on the stage, or `undefined`. @see model-pacer.ts */
  const modelPacerRef = useRef<
    | {
        readonly director: ModelPacer;
        readonly plan: BotPacerPlan;
        readonly riderMassKilograms: number;
      }
    | undefined
  >(undefined);
  /** Its line on the screen now, or `undefined`. */
  const [pacerSay, setPacerSay] = useState<string | undefined>();
  const pacerSayRef = useRef<string | undefined>(undefined);
  /**
   * What it is doing, as its last frame said (`model-pacer.ts` §`pacerDoing`),
   * for the HUD's pacer power field (#2864, the owner's ruling of 2026-11-20).
   * A ref: the HUD is drawn from the frame's state, which re-renders it.
   */
  const pacerDoingRef = useRef<PacerDoing | undefined>(undefined);
  /**
   * Whether the rider switched on a Delivery round in the chooser — #1818.
   * Per ride: a game is a choice about this one. The chooser asks for it only
   * with the realistic world chosen (DL6): hidden, the switch asks for nothing.
   */
  const [withDelivery, setWithDelivery] = useState(() => played === 'delivery');
  /**
   * Whether the setup is Delivery's own — #2579: opened from Delivery's
   * course picker, it shows the course, its round and Ride, and none of the
   * trainer game's route cards and loadout, until the rider asks for the
   * whole setup (`StageChooser.tsx` §`DeliverySetup`).
   */
  const [deliverySetup, setDeliverySetup] = useState(() => played === 'delivery');
  /**
   * Each saved route's houses for a round, by route id, once the round is
   * chosen — #2294, `delivery/courses.ts`. In memory only, and one number a
   * route. `courseCountsRef` keeps the counts made by profile, for the next
   * time the round is switched on.
   */
  const [courses, setCourses] = useState<ReadonlyMap<string, DeliveryCourse> | undefined>(
    undefined,
  );
  const courseCountsRef = useRef(new WeakMap<RouteProfile, number>());
  /**
   * Whether the rider switched on a lap race in the chooser, and which race
   * — #1907. Per ride, like the round beside it; one mode a ride, so turning
   * either on turns the other off, as the two ghosts do.
   */
  const [withLapRace, setWithLapRace] = useState(() => played === 'lap-race');
  const [lapRaceChoice, setLapRaceChoice] = useState<LapRaceChoice>(DEFAULT_LAP_RACE_CHOICE);
  /**
   * What the rider's instance last said of AI bots — #2710, ADR 0071 D-5.2:
   * the option is offered from it, and a race rides AI bots only when it says
   * a consent names the instance's model now. Asked while the rider chooses.
   */
  const [tacticsStatus, setTacticsStatus] = useState<TacticsStatus | undefined>(undefined);
  const tacticsStatusRef = useRef(tacticsStatus);
  tacticsStatusRef.current = tacticsStatus;
  /**
   * A consent call that could not be made, said beside the option — or that
   * the hosted sign-up held (#3983).
   */
  const [tacticsProblem, setTacticsProblem] = useState<'unreachable' | 'unconfirmed' | undefined>(
    undefined,
  );
  const tacticsRef = useRef(props.tactics);
  tacticsRef.current = props.tactics;
  /** The trace of the last race with AI bots whose record was kept, so a second teardown keeps none. */
  const lapRaceKeptRef = useRef<object | undefined>(undefined);
  /**
   * The group ride's setup — #3303, ADR 0101 D-1: the switch, the average
   * speed as typed in the rider's units, and the size of the group, as this
   * device kept them (`group-ride/choice.ts`). Read once, on mount, by the
   * path that writes it; one mode a ride, so a course opened for a game
   * starts with the group off, and switching the group on switches the race,
   * the round and the pacer off, as each of those switches the group off.
   */
  const [groupSetup, setGroupSetup] = useState(() => {
    const kept = readGroupRideKept(keptStorage());
    return {
      on: startsWith === 'group',
      speed: groupSpeedText(kept.targetSpeed, units),
      bots: kept.bots,
      targetSpeed: kept.targetSpeed,
      // #3420: the kind of ride, no-drop unless the rider chose a drop ride.
      kind: kept.kind,
      // #3425: whether the first-ride walkthrough was skipped or ridden to its end here.
      walkthroughSeen: kept.walkthroughSeen,
      // #3422: the coaching last chosen; learn, fading, on a device that kept none.
      level: kept.level,
      fade: kept.fade,
      // #3700: the rider's pull the ride starts at.
      riderPullSeconds: kept.riderPullSeconds,
    };
  });
  const groupSetupRef = useRef(groupSetup);
  /**
   * The group's switch as the device keeps it, which this screen's can differ
   * from: a game turns the group off for one ride and leaves this alone (#5057).
   */
  const groupKeptOnRef = useRef<boolean | undefined>(undefined);
  groupKeptOnRef.current ??= readGroupRideKept(keptStorage()).on;
  /** The rider's units now, for a speed typed after they changed. */
  const unitsOfGroupRef = useRef(units);
  unitsOfGroupRef.current = units;
  /** Change the setup and keep it on the device: a speed that does not read keeps the last that did. */
  const changeGroup = useCallback(
    (change: {
      readonly on?: boolean;
      readonly speed?: string;
      readonly bots?: number;
      readonly kind?: GroupRideKind;
      readonly walkthroughSeen?: true;
      readonly level?: CueLevel;
      readonly fade?: boolean;
      readonly riderPullSeconds?: number;
    }) => {
      const before = groupSetupRef.current;
      const keptOn = change.on ?? groupKeptOnRef.current ?? before.on;
      const speed = change.speed ?? before.speed;
      const next = {
        on: change.on ?? before.on,
        speed,
        bots: change.bots ?? before.bots,
        targetSpeed: groupSpeedTyped(speed, unitsOfGroupRef.current) ?? before.targetSpeed,
        kind: change.kind ?? before.kind,
        walkthroughSeen: change.walkthroughSeen ?? before.walkthroughSeen,
        level: change.level ?? before.level,
        fade: change.fade ?? before.fade,
        riderPullSeconds: groupPullSecondsOffered(change.riderPullSeconds)
          ? change.riderPullSeconds
          : before.riderPullSeconds,
      };
      if (
        next.on === before.on &&
        keptOn === groupKeptOnRef.current &&
        next.speed === before.speed &&
        next.bots === before.bots &&
        next.kind === before.kind &&
        next.walkthroughSeen === before.walkthroughSeen &&
        next.level === before.level &&
        next.fade === before.fade &&
        next.riderPullSeconds === before.riderPullSeconds
      ) {
        return;
      }
      groupSetupRef.current = next;
      setGroupSetup(next);
      groupKeptOnRef.current = keptOn;
      writeGroupRideKept(keptStorage(), { ...next, on: keptOn });
    },
    [keptStorage],
  );
  /**
   * The group switched off by another mode going on — one mode a ride: on this
   * screen only, and **the device keeps the rider's setting**, as a course
   * opened for a game leaves it. One lap race or one round is a choice about
   * one ride, so it does not undo a group kept on, as it does not a pacer
   * (#5057); and where the group is not offered the rider never saw it on
   * (#3369).
   */
  const groupOffThisRide = useCallback(() => {
    const next = { ...groupSetupRef.current, on: false };
    groupSetupRef.current = next;
    setGroupSetup(next);
  }, []);
  const chooseDelivery = useCallback(
    (value: boolean) => {
      setWithDelivery(value);
      if (value) {
        setWithLapRace(false);
        groupOffThisRide();
      }
    },
    [groupOffThisRide],
  );
  const chooseLapRace = useCallback(
    (value: boolean) => {
      setWithLapRace(value);
      if (value) {
        setWithDelivery(false);
        groupOffThisRide();
      }
    },
    [groupOffThisRide],
  );
  const choosePacer = useCallback(
    (value: boolean, groupOffered: boolean) => {
      changePacer({ on: value });
      if (!value) return;
      // The pacer is kept, so in the group's place it is kept there too. Where
      // no group was offered (a workout, the draft off, a Delivery level) the
      // rider chose nothing about the group, and the device keeps it (#3369).
      if (groupOffered) changeGroup({ on: false });
      else groupOffThisRide();
    },
    [changeGroup, changePacer, groupOffThisRide],
  );
  const chooseGroup = useCallback(
    (value: boolean) => {
      changeGroup({ on: value });
      if (value) {
        setWithLapRace(false);
        setWithDelivery(false);
        changePacer({ on: false });
      } else {
        // The device can hold both on (#3369). The group's "off" keeps the pacer
        // as it is shown too, or the next visit opens with one the rider last
        // saw off (#5095).
        changePacer({});
      }
    },
    [changeGroup, changePacer],
  );
  const chooseGroupSpeed = useCallback(
    (speed: string) => {
      changeGroup({ speed });
    },
    [changeGroup],
  );
  const chooseGroupBots = useCallback(
    (bots: number) => {
      changeGroup({ bots });
    },
    [changeGroup],
  );
  const chooseGroupKind = useCallback(
    (kind: GroupRideKind) => {
      changeGroup({ kind });
    },
    [changeGroup],
  );
  /** #3700: the rider's pull the ride starts at, kept on the device. */
  const chooseGroupPull = useCallback(
    (riderPullSeconds: number) => {
      changeGroup({ riderPullSeconds });
    },
    [changeGroup],
  );
  /**
   * #3425: the first-ride walkthrough skipped, or ridden to its end, kept on
   * this device so it is not offered again unprompted. The ride's frame loop
   * reads it through the ref, as it reads the setup.
   */
  const seeGroupWalkthrough = useCallback(() => {
    changeGroup({ walkthroughSeen: true });
  }, [changeGroup]);
  const seeGroupWalkthroughRef = useRef(seeGroupWalkthrough);
  seeGroupWalkthroughRef.current = seeGroupWalkthrough;
  // #3422: the coaching level, and whether learn fades.
  const chooseGroupLevel = useCallback(
    (level: CueLevel) => {
      changeGroup({ level });
    },
    [changeGroup],
  );
  const chooseGroupFade = useCallback(
    (fade: boolean) => {
      changeGroup({ fade });
    },
    [changeGroup],
  );
  /**
   * Where the rider said their hands are — #365.
   *
   * ⚠️ **Per ride rather than on the athlete row**, like the wind beside it
   * and unlike the weight, or the pacer the device keeps (#5057). A rider changes position half a dozen
   * times in an hour and picks a different one for a hilly route than for a
   * flat one; a stored preference would be a setting they had to remember to
   * change. It is also the cheaper answer honestly: persisting it is a store
   * migration, and #365 asks for a rider-facing choice rather than for a saved
   * one.
   */
  const [position, setPosition] = useState<RidingPosition>(DEFAULT_RIDING_POSITION);
  /** #2578: the weather a level's round rides in, chosen in the setup; the level's own unless changed. */
  const [levelWeather, setLevelWeather] = useState<LevelWeatherChoice>('level');
  const [withWind, setWithWind] = useState(false);
  const [windSpeed, setWindSpeed] = useState('');
  const [windFrom, setWindFrom] = useState(String(DEFAULT_WIND_FROM_BEARING));
  /**
   * #3281: the ride's light and weather, the device's choice — read when the
   * setup opens and written when the rider changes it, so it survives a restart.
   */
  const [rideSky, setRideSky] = useState<RideSkyChoice>(() => readRideSkyChoice(deviceStorage()));
  const chooseRideSky = useCallback((choice: RideSkyChoice): void => {
    setRideSky(choice);
    writeRideSkyChoice(deviceStorage(), choice);
  }, []);
  const [phase, setPhase] = useState<Phase>('choosing');
  /**
   * The room this device is in — made or joined on the picker's room panel
   * (#784). A ref beside it for {@link begin}, which reads it at the press.
   */
  const [entered, setEnteredState] = useState<EnteredRoom | undefined>(undefined);
  const enteredRef = useRef<EnteredRoom | undefined>(undefined);
  /**
   * The rider's own draft strength for the room entered, in whole percent —
   * #4602, the owner's ruling of 2026-12-20 (option (c)): set on the room
   * panel before the ride, because a phone's ride draws no slider, and what a
   * group ride started from the panel joins its room holding ({@link begin}).
   * Full until the rider moves it, and full again in another room. A ref
   * beside it for {@link begin}, which reads it at the press. ⚠️ It is the
   * PANEL's figure and nothing else writes it: a move on the ride's HUD is
   * not carried back, and it is stored nowhere (ADR 0038's 2026-12-20 entry:
   * a rider's strength is not remembered between rides), so a ride from the
   * panel starts at what the panel shows.
   */
  const [roomStrength, setRoomStrengthState] = useState(100);
  const roomStrengthRef = useRef(100);
  const setRoomStrength = useCallback((percent: number) => {
    roomStrengthRef.current = percent;
    setRoomStrengthState(percent);
  }, []);
  const setEntered = useCallback(
    (room: EnteredRoom | undefined) => {
      // #4602: a strength is set for ONE room; another starts at full.
      if (room?.roomId !== enteredRef.current?.roomId) setRoomStrength(100);
      enteredRef.current = room;
      setEnteredState(room);
    },
    [setRoomStrength],
  );
  /**
   * A race this ride was in that the room said is over — #785: its result is
   * shown on the picker once the ride ends, and never before the room says so.
   */
  const [raceOver, setRaceOver] = useState<
    | {
        readonly roomId: string;
        /** `undefined`: the rider left the race before the room said it was over (N5). */
        readonly finishers: number | undefined;
        readonly ownWatts: number | undefined;
      }
    | undefined
  >(undefined);
  /**
   * The end-of-ride question, while it is open — #2349. *End ride* opens it
   * (and so does Android's back, `shell/ride-back.ts`); nothing ends the ride
   * but an answer to it. ⚠️ The game's own state rather than the ride
   * controller's `stopArmed`: a game ride need not be recording, and one that
   * is not is asked too (#2349, item 6). Opening it changes nothing about the
   * ride: the simulation runs on as it was and nothing is sent to the trainer.
   */
  const [endAsk, setEndAsk] = useState<EndRideStep | undefined>(undefined);
  /**
   * Whether the question open now was opened by the finish — #3336: the end of
   * a point-to-point route, reached. Labelled as the finish, and opened with
   * no press, so focus stays where it is (`Button.tsx` §`focusOnMount`).
   */
  const [endAtFinish, setEndAtFinish] = useState(false);
  /** {@link endAsk}, for the frame loop, which the question's opening does not re-run. */
  const endAskRef = useRef<EndRideStep | undefined>(undefined);
  useEffect(() => {
    endAskRef.current = endAsk;
  }, [endAsk]);
  /** How the last game ride was ended, said on the picker — #2349. */
  const [rideEnded, setRideEnded] = useState<RideEndedAs | undefined>(undefined);
  /**
   * Whether a press on *Start the race* is on its way, and what it was told
   * (#785): `unconfirmed`, held by the hosted sign-up (#3983).
   */
  const [starting, setStarting] = useState<'asking' | 'refused' | 'unconfirmed' | undefined>(
    undefined,
  );
  /**
   * What the race's notice says, as a key the tick sets — #785. A rider held
   * on the line has a simulation state that does not change, so the tick's
   * `setState` of it schedules no render; this does, when the race moves on
   * or its countdown loses a second, and not otherwise.
   */
  const [, setRaceShown] = useState('');
  /** The words last set, so an unchanged notice costs no render at all (#482's rule). */
  const raceShownRef = useRef('');
  const [state, setState] = useState<GameState | undefined>(undefined);
  /** #2078: the ring of the last ten minutes, one per game ride, and what it last held. */
  const recentTraceRef = useRef<RecentTrace>(createRecentTrace());
  /**
   * #3152: a capture ride's recorder figures, kept in memory — one per ride,
   * and `undefined` on every other ride. @see CaptureRecording
   */
  const captureRecordingRef = useRef<CaptureRecording | undefined>(undefined);
  /**
   * What the HUD shows of {@link captureRecordingRef}, copied out whenever it
   * takes a second, so the HUD re-renders on state rather than reading a ref
   * during render (PR #3160's review). `undefined` on every other ride.
   */
  const [captureFigures, setCaptureFigures] = useState<
    | {
        readonly seconds: number;
        readonly lapSeconds: number;
        /** #2263: the lap in progress's average power. */
        readonly lapPower: Watts | undefined;
        readonly totals: RideTotals;
      }
    | undefined
  >(undefined);
  /** #3153: a capture ride's frames and events, for the capture tool. @see CaptureLog */
  const captureLogRef = useRef<CaptureLog | undefined>(undefined);
  /** #3153: a capture ride's scripted presses still to make. @see CaptureCues */
  const captureCuesRef = useRef<CaptureCues | undefined>(undefined);
  /** #4937: the film shot this ride is filmed as, in a capture build that was handed one. */
  const captureFilmRef = useRef<CaptureFilm | undefined>(undefined);
  /** #3154: the ride distance of the junction a capture's last turn was pressed at. */
  const captureTurnedAtRef = useRef<number | undefined>(undefined);
  /** #3153: what `WorkoutStrip` draws of a capture's workout, copied out each second. */
  const [captureWorkoutGraph, setCaptureWorkoutGraph] = useState<
    ReturnType<CaptureWorkout['graphAt']> | undefined
  >(undefined);
  /**
   * #2420: the HUD's 3 s power, fed by the loop after the simulation took the
   * raw reading. Read by the HUD and the announcer, and by nothing else. A new
   * ride's clock starts again from nought, and a clock that goes back starts the
   * average again (`power-average.ts`), so no watt of the last ride is in the
   * next.
   */
  const powerAverageRef = useRef<PowerAverage>(createPowerAverage());
  const [recentTrace, setRecentTrace] = useState<
    { readonly samples: readonly TraceSample[]; readonly written: number } | undefined
  >(undefined);
  /**
   * The rung the ride is drawing at. Only the LEVEL is state — #482.
   *
   * ⚠️ **It used to be the whole `QualityState`, and that re-rendered the HUD
   * on the frames a cap skips.** `nextQuality` returns a new object on every
   * sample, because its `pressure` counter moves on every sample, so each
   * sample was a render — and a sample is taken on the animation frame AFTER a
   * drawn frame, which under a 30 fps cap on a 60 Hz display is every skipped
   * frame. `if (paced.draw)` around the tick's `setState` therefore skipped
   * nothing at 30 fps and a third of what it should at 20; #481's review found
   * the gate untested, and the test written for it (`GameView.test.tsx`
   * §"re-renders the HUD only on the frames it draws") found this. The counter
   * lives in {@link qualityRef}, which nothing renders from.
   */
  const [qualityLevel, setQualityLevel] = useState<QualityLevel>(INITIAL_QUALITY.level);
  /**
   * Whether the ride is on `quality.ts`'s REALISTIC ladder — #475, ADR 0026
   * D-3. The other half of the rung, state for {@link qualityLevel}'s reason:
   * it changes at most twice a ride (chosen at the start; left for good on a
   * failed load or a hot device), and each change is a whole world.
   */
  const [realisticRung, setRealisticRung] = useState(false);
  /**
   * The ladders' full state, pressure included — {@link qualityLevel} says why
   * it is a ref. A {@link WorldQualityState} since #475, so the one policy that
   * moves a ride between the two worlds, `nextWorldQuality`, is the one this
   * loop feeds; for a ride that did not choose realism it IS `nextQuality`.
   */
  const qualityRef = useRef<WorldQualityState>(STYLISED_START);
  /**
   * THIS ride's record of why the realistic ladder moved — #2289. A new one
   * for each realistic ride; none for a stylised one. What it returns is kept
   * on the device (`realistic-report.ts`) and shown under Settings › Game world.
   */
  const realisticWatchRef = useRef<RealisticWatch | undefined>(undefined);
  /**
   * The kit colour THIS ride is drawn in — #623. Read when the ride starts, as
   * the mass is, and handed to the view when the view exists: the view may be
   * built after `start`, because `three` arrives asynchronously.
   */
  const kitColourRef = useRef<KitColour | undefined>(undefined);
  /**
   * The body THIS ride's rider is drawn as — #2839. Read when the ride starts
   * and held for it, as {@link kitColourRef} is; every frame's rider marker
   * carries it (`scene.ts` §`SceneInput.riderBody`).
   */
  const riderBodyRef = useRef<RiderBody | undefined>(undefined);
  /**
   * THIS ride's season — #1622. Read once when a live ride starts, from the
   * rider's day and the route, and handed to the view when the view exists,
   * as {@link kitColourRef} is. Never re-read mid-ride: a ride that crosses
   * midnight keeps the day it started on.
   */
  const seasonRef = useRef<Season>(NO_SEASON);
  /**
   * #3281: what THIS ride's frames carry for its light and weather, settled
   * at the press — `undefined` in clear daylight and on a Delivery round,
   * which rides in its own (`port.ts` §`SceneFrame.weather`).
   */
  const rideWeatherRef = useRef<DeliveryWeatherFrame | undefined>(undefined);
  /**
   * Whether THIS ride asked for the realistic world — read from the device at
   * the start of the ride (`world-preference.ts`), off unless the rider chose
   * it in Settings. The renderer is asked to load it only when this is true,
   * which is what keeps the realistic set out of every other ride's download
   * (ADR 0026 D-7).
   */
  const realisticWantedRef = useRef(false);
  /**
   * The loading screen a realistic ride waits on, while it is up, and whether
   * it offers the simple world yet — #4362. `undefined` on every other screen.
   * `onlyScenery`: the world has loaded and stage 1 waits only on the route's
   * corridor read, so *Start without scenery* can start a realistic ride
   * (the owner's ruling of 2026-12-14 on PR #4402); offered once
   * `simpleOffered` is too.
   * @see RealisticLoading
   */
  const [worldLoading, setWorldLoading] = useState<
    { readonly simpleOffered: boolean; readonly onlyScenery: boolean } | undefined
  >(undefined);
  /**
   * The wait the loading screen is on, in either stage — #4362. Its button and
   * `teardown` end it; the load (stage 1) and the loop (stage 2) end it too.
   * @see realistic-start.ts
   */
  const worldWaitRef = useRef<WorldWait | undefined>(undefined);
  /**
   * The stage-1 wait *Start without scenery* ends, set once its world has
   * loaded — PR #4402's review. Its own, not {@link worldWaitRef}: a press in
   * the render between the read answering and the button going would
   * otherwise end stage 2's wait, which takes it as the first frame prepared.
   * Ending a stage-1 wait that has already ended changes nothing.
   */
  const sceneryWaitRef = useRef<WorldWait | undefined>(undefined);
  /** The loading screen's two buttons, for the focus move as the second goes. */
  const simpleButtonRef = useRef<HTMLButtonElement | null>(null);
  const sceneryButtonRef = useRef<HTMLButtonElement | null>(null);
  const loadingStatusRef = useRef<HTMLParagraphElement | null>(null);
  /**
   * Aborted when the rider leaves the loading screen while the world's files
   * arrive (stage 1), and only then — #4375. Once no ride waits on the load,
   * its requests still in flight are aborted (`three-renderer.ts`
   * §`loadRealisticWorldOnce`). Cleared as soon as stage 1 ends any other way:
   * *Start in the simple world* keeps the load going, and the world it brings
   * is kept for the next ride of the visit.
   */
  const worldLeaveRef = useRef<AbortController | undefined>(undefined);
  /**
   * Stage 2 of the wait: the ride is built and the loop runs, and the ride
   * has NOT started — #4362. While this is set the loop builds and prepares
   * the first frame and nothing else: no step, no grade, no countdown, nothing
   * to the recording. `begin` clears it once the recording has started.
   */
  const worldHeldRef = useRef<WorldWait | undefined>(undefined);
  /**
   * The id of the route the ride is on, while it rides one — #4351: a saved
   * route's, or a built-in circuit's, level's or preset's; never the open
   * world's card. Told to the recording on every frame (`rodeRoute`).
   */
  const gameRouteRef = useRef<string | undefined>(undefined);
  /** The timer that offers the simple world, while one is running — #4362. */
  const simpleOfferRef = useRef<number | undefined>(undefined);
  /**
   * The renderer THIS ride's press loaded for its loading screen — #4362. The
   * loop builds the view from it rather than asking for `three` again: one
   * load a ride, as before. `undefined` for a ride that loaded nothing at its
   * press. Whether the world loaded with it is not kept here (#4409): `begin`
   * starts a ride whose world did not load stylised, so the loop reads
   * `realisticWantedRef` and the quality's `realistic` instead.
   */
  const pressLoadedRef = useRef<{ readonly renderer: GameRenderer } | undefined>(undefined);
  /**
   * What the rider is told about the world they are riding in, and the ride
   * time at which it was first shown — #475. `undefined` for a ride in the
   * world it asked for. ADR 0026 D-7: *"offline with the realistic world
   * chosen, the game falls back to the stylised world and says so"*; and the
   * same when a hot device steps a ride out of realism.
   */
  const [worldNotice, setWorldNotice] = useState<
    { readonly text: string; readonly from: number } | undefined
  >(undefined);
  /**
   * #3404: the optional modes a fault in a frame ended, said for
   * STANDING_NOTICE_SECONDS of ride from when it ended, on the world notice's
   * rule. @see ride-fault.ts
   */
  const [modeEnded, setModeEnded] = useState<
    { readonly text: string; readonly from: number } | undefined
  >(undefined);
  /**
   * #3404: what the rider is told once the core of the ride failed and the
   * loop stopped, the trainer let go. Stands until the ride ends. @see ride-fault.ts
   */
  const [rideStopped, setRideStopped] = useState<string | undefined>(undefined);
  /**
   * What the HUD says of a Delivery round asked for and not ridden, and the
   * ride time it says it from — #1818, on the world notice's rule: too few
   * houses in reach, or no houses read to count. `undefined` on every ride
   * that runs the round it asked for, or asked none.
   */
  const [noRound, setNoRound] = useState<
    { readonly text: string; readonly from: number } | undefined
  >(undefined);
  /**
   * What the HUD's notice cell says of a solo race's AI bots, and the ride
   * time it says it from — #2710, `lap-race/ride-race.ts`
   * §`lapRaceModelNote`: that they race, or, once the instance refused the
   * race's start, that they are not available (ADR 0071 D-6.3). On the world
   * notice's rule, for STANDING_NOTICE_SECONDS of ride (a held countdown is
   * not ride, so it stands through the countdown and that long after it),
   * because the standings are drawn on a tablet only (ADR 0051 D-7), and
   * since #2868 they carry only the line that the bots are not available:
   * that they race is said on the pre-race screen and, during the race,
   * here. `undefined` on every other ride.
   */
  const [aiBotsNotice, setAiBotsNotice] = useState<
    { readonly text: string; readonly from: number } | undefined
  >(undefined);
  /**
   * #4004: the AI pacer refused for the rest of the ride on the project's
   * hosted instance — the rider's monthly AI minutes used, or the month's AI
   * budget — said on {@link aiBotsNotice}'s rule, from the ride time it was
   * refused at. `undefined` on every other ride.
   */
  const [aiPacerNotice, setAiPacerNotice] = useState<
    { readonly text: string; readonly from: number } | undefined
  >(undefined);
  /**
   * Whether the HUD says the round is waiting for the town — #2392, the
   * owner's ruling of 2026-11-09: from the press of a realistic Delivery ride
   * until its round begins (@see deliveryWaitingRef). `false` on every other ride.
   */
  const [townLoading, setTownLoading] = useState(false);
  /**
   * The lap that has just ended, and the ride time it ended at — #1312. On
   * the HUD for `lap-text.ts` §`LAP_NOTICE_SECONDS` of ride, the world
   * notice's rule, and `undefined` until the rider completes the course with
   * a recording under the ride.
   *
   * ⚠️ `status`: whether the notice is itself a status message (SC 4.1.3) —
   * `true` when the HUD's one region is NOT going to say this lap, which is
   * with announcements off (`announce.ts`, rank 5e). The lap is gone in ten
   * seconds and is on no other part of the stage, so with nothing saying it a
   * screen-reader rider would have no way to it; with announcements on the
   * region says it, and a second live region would say it twice.
   */
  const [lapNotice, setLapNotice] = useState<
    { readonly summary: LapSummary; readonly from: number; readonly status: boolean } | undefined
  >(undefined);
  /**
   * The ride's light notice, and the ride time it began at — #2388. On the
   * HUD for `ride-notice.ts` §`RIDE_NOTICE_SECONDS` of ride, at most once a
   * ride. `status` is {@link lapNotice}'s: the notice is its own polite status
   * message only where the HUD's one region will not say it.
   */
  const [rideNotice, setRideNotice] = useState<
    { readonly notice: RideNotice; readonly from: number; readonly status: boolean } | undefined
  >(undefined);
  /** #2388: whether this ride has had its notice; reset as each ride starts. */
  const rideNoticeDoneRef = useRef(false);
  /** #2388: the notice's sentence, owed to the HUD's one region while it is on (rank 5j). */
  const rideNoticeOwedRef = useRef<{ readonly text: string; readonly until: number } | undefined>(
    undefined,
  );
  /** #2388: whether *Lock* is on, as the HUD last said (`HudPanelProps.onTouchLock`). */
  const touchLockedRef = useRef(false);
  /**
   * Every lap the recording has stated on this ride — #2080, the last answer
   * of `courseLine` that had laps in it — for the HUD's lap splits panel.
   * Emptied as each ride starts, as the recording's own laps are.
   */
  const [rideLaps, setRideLaps] = useState<readonly LapFigures[]>([]);
  /** How many times this ride has completed its course. @see course-laps.ts */
  const lapsDoneRef = useRef(0);
  /** The ride second the recording was last told how far round its lap is — #1322. */
  const lapProgressSecondRef = useRef<number | undefined>(undefined);
  /** The course this ride is on, for `teardown`, which closes over nothing of the ride. */
  const courseRef = useRef<RouteProfile | undefined>(undefined);
  /**
   * Where a solo lap race's lap of this ride is kept if it is the loop's best
   * — #2319: the rider's saved loop, and the port's {@link GamePort.recordBestLap}.
   * `undefined` on a built-in circuit or level, the open world, a simulated
   * rider's ride, a route that is no loop, and with no port to keep it.
   */
  const bestLapRef = useRef<
    | { readonly route: string; readonly keep: (route: string, lap: number) => Promise<void> }
    | undefined
  >(undefined);
  /**
   * The finished lap's sentence, still owed to the HUD's one region, and the
   * ride time after which it is no longer worth saying — #1312. Offered on
   * every call until it comes back as `kind` (`announce.ts`, rank 5e).
   */
  const lapOwedRef = useRef<{ readonly text: string; readonly until: number } | undefined>(
    undefined,
  );
  /**
   * What the trainer could be told when this ride started — #362.
   *
   * ⚠️ **Read once, at the start of the ride, and held for its length**, which
   * is the rule `rideConditionsFor` and the wind already follow and is stated at
   * `GameTrainerPort.readTrainer`. Control lost mid-ride therefore arrives as a
   * *refused write* rather than as a silent change of state, which is the
   * honest shape: the rider is told the hills stopped reaching the trainer,
   * with the reason the machine gave.
   */
  const [trainer, setTrainer] = useState<GameTrainer>(NO_GAME_TRAINER);
  /**
   * What the rider has done with the standing notice — #437. `auto` until they
   * touch *Trainer notice*, after which it is theirs. Reset by `start`, so a
   * second ride shows its notice open again.
   */
  const [noticeChoice, setNoticeChoice] = useState<'auto' | 'open' | 'closed'>('auto');
  /**
   * What the HUD's one live region says — #397. Written only when the
   * announcer produces a sentence, which is on very few frames by design.
   */
  const [announcement, setAnnouncement] = useState('');
  /** What the region holds, for the pause's timer. */
  const announcementRef = useRef(announcement);
  announcementRef.current = announcement;
  /** The announcer's carry-over, threaded frame to frame. @see announce.ts */
  const announcerRef = useRef<AnnouncerState>(INITIAL_ANNOUNCER);
  /**
   * What the rider asked to hear — read from THIS DEVICE at the start of each
   * ride (#395 decided the device, not the athlete row), off by default.
   */
  const announcementsRef = useRef<AnnouncementPreference>(DEFAULT_ANNOUNCEMENTS);
  /**
   * The route's climbs and descents, found once per ride, and the approach
   * last announced — #399. Refs for `announcerRef`'s reason: the loop reads
   * them on every frame and must not re-run when they change.
   */
  const slopesRef = useRef<readonly Slope[]>([]);
  const slopeAnnouncedRef = useRef<SlopeAnnounced>(undefined);
  /**
   * The trainer's two sentences, fed to the HUD's ONE region — #445. Until
   * #445 each was a `live` `StatusMessage` of its own, so the HUD carried three
   * regions while a notice stood and a power reading could be said in the same
   * second as either. Rank 1 in `announce.ts` (`trainer-lost`), because a
   * refused gradient write is how control lost ARRIVES in the game (see
   * {@link trainer}) and the road notice is the same fact known at the start.
   *
   * - `roadNoticeRef`: the notice this ride started with, said on its first
   *   frame and then cleared — it was "announced when it appears", and it
   *   appears with the ride.
   * - `gradientFaultRef`: the fault last seen, so one fault is said once.
   */
  const roadNoticeRef = useRef<string | undefined>(undefined);
  /**
   * The trainer port, for `teardown` — #447. A ref because `teardown` is a
   * stable callback that must read the port as it is when the ride ENDS.
   *
   * ⚠️ **This used to be `workoutHeldRef`, sampled once when the ride
   * started, and #448's review is why it is not.** A workout that ran out
   * while the rider was on this route was still "held" at teardown, so the
   * game only `end`ed and the audio context kept running with nothing to play
   * — the idle audio thread #447 set out to stop. What decides it now is the
   * port read at teardown: suspend unless a workout is there AND not finished.
   */
  const trainerPortRef = useRef(props.trainer);
  trainerPortRef.current = props.trainer;
  /**
   * Whether this ride still draws the riders' shadow map — #426, #547. Read at
   * the start of each ride, like every other choice here: ON for a stylised
   * ride unless THIS DEVICE turned it off, and there is no control for that
   * (`quality.ts` §`RIDER_SHADOW_MAP_STORAGE_KEY` says why). The ladder's first
   * step down clears it for the rest of the ride. @see rungFor
   */
  const shadowMapRef = useRef(false);
  /**
   * The render-scale ceiling this ride draws under, read at the start of each
   * ride like {@link shadowMapRef}: what THIS device stored for a measurement
   * (#3358), or 0.67 on an iPhone or iPad (#3401). `undefined`, which is every
   * Android device and browser that stored nothing, is no ceiling.
   * @see quality.ts startingRenderScaleCap
   */
  const renderScaleCapRef = useRef<number | undefined>(undefined);
  /**
   * The edge smoothing this ride draws with, read at the start of each ride
   * beside {@link renderScaleCapRef} — #4638: `fxaa` in the Android app on a
   * screen of two pixels a CSS pixel or more, `none` everywhere else.
   * @see quality.ts startingEdgeSmoothing
   */
  const edgeSmoothingRef = useRef<EdgeSmoothing>('none');
  const gradientFaultRef = useRef<string | undefined>(undefined);
  /**
   * The running workout's eased sentence last seen, so one is said once — #585.
   * A workout started on the Ride screen keeps ticking while the rider is in
   * the game, and its stall rescue can ease the trainer mid-ride; this is what
   * the loop compares against, and the HUD's notice reads the port directly.
   * Cleared when a ride starts, so a rescue already in force is said as the
   * ride begins — on the frame AFTER the road notice's, for the reason at the
   * comparison in `tick`.
   */
  const easedRef = useRef<string | undefined>(undefined);
  /**
   * The running workout's heart-rate hold sentence last seen, and when one
   * was last offered — #1240. Cleared when a ride starts; the first sentence
   * seen is then recorded and not said (#394's rule), and a change after it
   * is said at most once a minute, announcements on only.
   */
  const holdSeenRef = useRef<HoldAnnounced>(NOTHING_ANNOUNCED);
  /**
   * The accepted re-plan last offered to the region, by its revision —
   * #1244. Set at a ride's start to the one already waiting, which is then
   * not said (#394's rule: never on first appearance).
   */
  const planOfferedRef = useRef<number | undefined>(undefined);
  /** The discarded re-plan last said to have been discarded, by its revision — #1244. */
  const planDiscardedSaidRef = useRef<number | undefined>(undefined);
  /**
   * #1329: the rider pressed *Switch re-plans off* on the HUD and the answer
   * — `replan-text.ts` §`REPLANS_OFF` — is owed to the region: offered on
   * every call until it is said (a lower event behind a higher one is
   * dropped, #647's "owed" rule), with announcements on only. The control
   * going is what a rider with them off sees, as with *Keep the plan*.
   */
  const replansOffOwedRef = useRef(false);
  /**
   * Whether *"Keep the screen on: …"* has been SPOKEN on this ride while the
   * refusal stands — #647, `GameTrainerPort.recordingMayStop`. Cleared when a
   * ride starts, so a refusal already standing is said once as the ride
   * begins (the road notice's rule for a condition the ride starts under,
   * which the rider may not have heard on the Ride screen), and cleared when
   * the refusal does, so one that comes back is said again.
   *
   * ⚠️ **SPOKEN, not offered — #693's review.** `announce.ts` holds one
   * pending event and a higher one arriving replaces it, so a sentence offered
   * once, on the frame it appeared, could be displaced by a climb ahead and
   * never said. It is offered on every frame until the core returns it.
   */
  const mayStopSaidRef = useRef(false);
  /**
   * Why this ride is not being recorded, where the press of *Ride* could not
   * start its recording — #2381. Set in `begin`, cleared by the next ride.
   * The HUD shows it for the ride's first {@link STANDING_NOTICE_SECONDS}, the
   * road notice's time open (#437), and then gives the cell back: the dashed
   * *Moving* stays for the rest of the ride.
   */
  const [notRecorded, setNotRecorded] = useState<NotRecordedAs | undefined>(undefined);
  /**
   * Its sentence, owed to the HUD's one region until said — #2381, on #647's
   * rule (@see mayStopSaidRef): offered on every frame but the road notice's,
   * until the core returns it, and then never again this ride.
   */
  const notRecordedOwedRef = useRef<string | undefined>(undefined);
  /** @see useOneNoticeOnly */
  const narrowUpright = useOneNoticeOnly();
  /** #2381, round 4. @see SHORT_OF_SPACE_QUERY */
  const shortOfSpace = useShortOfSpace();
  /**
   * The side camera — #551. The hook is what re-renders the HUD when the
   * phone's state changes, including while the ride is paused and the loop is
   * not running; the ref is what the loop reads, so `tick` does not re-run
   * when the port does. `sideLostRef` is what the loop last saw, so a lost
   * link is said once, when it goes — `side-camera.ts` §`sideCameraLostEvent`.
   */
  const sideCamera = useSideCamera(props.sidePairing);
  /** @see useRideMovingSeconds */
  const movingSeconds = useRideMovingSeconds(props.trainer);
  /** @see useRideElapsedSeconds */
  const elapsedSeconds = useRideElapsedSeconds(props.trainer);
  /** @see useRideLapSeconds */
  const lapSeconds = useRideLapSeconds(props.trainer);
  /** @see useRideLapAveragePower */
  const lapPower = useRideLapAveragePower(props.trainer);
  /** @see useRideTotals */
  const rideTotals = useRideTotals(props.trainer);
  /** @see useOwnThresholdPower */
  const thresholdPower = useOwnThresholdPower(props.port);
  /** #2388: the riding streak, read in the loop for a ride notice. @see useRideStreak */
  const rideStreakRef = useRef<number | undefined>(undefined);
  rideStreakRef.current = useRideStreak(props.port);
  const groupSoloPace = useGroupRideSoloPace(props.port);
  /** @see useOwnThresholdHeartRate */
  const thresholdHeartRate = useOwnThresholdHeartRate(props.port);
  /** Both thresholds, for the AI pacer's ask in the frame loop (#2760). */
  const ownThresholdsRef = useRef<{
    readonly power: Watts | undefined;
    readonly heartRate: BeatsPerMinute | undefined;
  }>({ power: undefined, heartRate: undefined });
  ownThresholdsRef.current = { power: thresholdPower, heartRate: thresholdHeartRate };
  /** @see useRidePowerZoneTime */
  const powerZoneTime = useRidePowerZoneTime(props.trainer, thresholdPower);
  /** @see useRecordingPaused */
  const recordingPaused = useRecordingPaused(props.trainer);
  /**
   * Whether the HUD's own *Pause* paused the recording under the ride — #2656:
   * the answer of `GameTrainerPort.pauseRecording` for the press that paused
   * the game, `undefined` while the game is not paused. Its *Resume* resumes
   * the recording only when this says the game paused it (#516: a pause the
   * rider made on the Ride screen, the engine's, or a recovery's is not resumed
   * for them). A promise because the press does not wait: the game pauses on
   * the frame it is pressed, and the recording as soon as its checkpoint is
   * written.
   */
  const recordingPausedHereRef = useRef<Promise<boolean> | undefined>(undefined);
  /**
   * The recording work of every press so far, in order — #2656's review (L1).
   * `pauseRecording` answers from the controller's cached snapshot, which says
   * `recording` until the awaited pause has been told, so a second *Pause*
   * inside the first's checkpoint write would see no pause to take and answer
   * `true`, and the first *Resume* would then resume the recording under a
   * paused game. Each press waits for the one before it.
   */
  const recordingWorkRef = useRef<Promise<unknown>>(Promise.resolve());
  /** @see useRecordingPausedByRider */
  const recordingPausedByRider = useRecordingPausedByRider(props.trainer);
  /**
   * Whether a resume of the recording asked for on this screen has not
   * answered yet — #3621. The recording reads paused for some frames after
   * the press, and a group ride is held through them: nothing says *paused*
   * of a ride the rider has just resumed.
   */
  const [resumingRecording, setResumingRecording] = useState(false);
  /** {@link resumingRecording}, for the loop — #3693. @see soloRideStands */
  const resumingRecordingRef = useRef(false);
  resumingRecordingRef.current = resumingRecording;
  /** Resume the recording after the work before it, and say when it has answered. */
  const resumeRecordingHere = (after: Promise<unknown>, only?: (paused: unknown) => boolean) => {
    const trainer = props.trainer;
    setResumingRecording(true);
    recordingWorkRef.current = after
      .then((paused) =>
        only === undefined || only(paused) ? trainer?.resumeRecording?.() : undefined,
      )
      .catch(() => undefined)
      .finally(() => {
        setResumingRecording(false);
      });
  };
  const sidePairingRef = useRef(props.sidePairing);
  sidePairingRef.current = props.sidePairing;
  const sideLostRef = useRef(false);
  /**
   * This ride's sounds — #400. Made inside the *Ride* press, so the audio
   * context is resumed from a gesture.
   *
   * ⚠️ **Released in `teardown` since #447, and this note used to say it was
   * deliberately NOT ended there** — because the game plays only the short
   * distance sound, which stops by itself, so an `end` there was unobservable
   * and deleting it left every test green. What #447 adds is observable: the
   * port is told it may `suspend`, and `sounds.a11y.test.tsx` counts that. A
   * ride that ENDS while a workout is still running — read from the port at
   * that moment, {@link trainerPortRef} — only `end`s, because its tone must
   * find the context awake.
   */
  const cuesRef = useRef<RideCues | undefined>(undefined);
  /** #3012: this ride's game sounds, on the game bus; made only for a ride that runs a round. */
  const effectsRef = useRef<GameEffects | undefined>(undefined);
  /** What the rider chose for sound, read at the start of each ride. */
  const [sound, setSound] = useState<CuePreference>(DEFAULT_CUES);
  const soundsOut = props.sounds;
  /** The rider's units, for the spoken distance, read inside the loop. */
  const unitsRef = useRef(units);
  unitsRef.current = units;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  /** #783: the other riders' names, laid over the world. @see layNameTags */
  const namesRef = useRef<HTMLDivElement | null>(null);
  /** #2755: the markers at the world's edge for a pacer or a ghost out of view. @see layOffScreenMarkers */
  const offScreenRef = useRef<HTMLDivElement | null>(null);
  /**
   * #2755: the HUD's panels as boxes over the world, read off the page at
   * most every {@link HUD_BOXES_MS} and only while a marker is placed, and
   * the world's size they were read at. @see boxesOver
   */
  const worldSizeRef = useRef<{ readonly width: number; readonly height: number } | undefined>(
    undefined,
  );
  const hudBoxesRef = useRef<
    | {
        readonly at: number;
        readonly width: number;
        readonly height: number;
        readonly boxes: readonly PageBox[];
      }
    | undefined
  >(undefined);
  const simulationRef = useRef<GameSimulation | undefined>(undefined);
  /**
   * #4363: what this ride's moving cars remember from frame to frame
   * (`scene.ts` §`MovingCarMemory`), made afresh as each ride starts and
   * handed to every frame of it, so no other ride's frames, and no other
   * caller of `sceneFrame`, can change what this one draws. Made on first use
   * rather than on every render.
   */
  const movingCarMemoryRef = useRef<MovingCarMemory | undefined>(undefined);
  /** #4645: what THIS ride's route has planted beside it by eye, or none. */
  const compositionRef = useRef<Composition | undefined>(undefined);
  /** #4641: the stored light of THIS ride's route, once its index is read. */
  const storedShadeRef = useRef<StoredIndex | undefined>(undefined);
  /**
   * #4554, ADR 0114: the round's moving cars, planned once as it begins from
   * what it placed (`delivery/traffic.ts`), on a ride with a map; none
   * otherwise. Read by the frame alone: nothing that steps the round, scores
   * it, speaks or writes to the trainer sees one.
   */
  const roundTrafficRef = useRef<DeliveryTraffic | undefined>(undefined);
  const viewRef = useRef<RendererView | undefined>(undefined);
  /**
   * A view being built a part a task for a ride held on its loading screen —
   * #4709 (`port.ts` §`GameRenderer.createInParts`). The ride's, as
   * {@link viewRef} is: set from the ask until the view is taken or refused,
   * so no second one is asked for, and stopped by `teardown` alone.
   */
  const viewBuildRef = useRef<{ stopped: boolean } | undefined>(undefined);
  /**
   * The view that has been prepared — #547. The loop draws the world only into
   * THIS view, so a ride's first shown frame never builds a program or uploads
   * a buffer: Part T measured a 4 950 ms GPU frame at the start of a ride with
   * the shadow map when it did. Compared by IDENTITY in the loop, so the last ride's view
   * settling late does not make the next ride's ready. @see RendererView.prepare
   */
  const preparedViewRef = useRef<RendererView | undefined>(undefined);
  /** The view whose `prepare` is in flight, so it is asked once. @see preparedViewRef */
  const preparingViewRef = useRef<RendererView | undefined>(undefined);
  /**
   * Which `prepare` may mark its view ready — #2663. Moved on by every ask and
   * by the realistic world's arrival, so a warm-up the arrival overtook
   * settles into nothing: only the one asked AFTER the swap readies the view.
   */
  const prepareRoundRef = useRef(0);
  const ghostRef = useRef<GhostTrack | undefined>(undefined);
  /**
   * Whose ghost {@link ghostRef} is, when it is another rider's — #331: their
   * display name, which the HUD's gap field is labelled with. `undefined` for
   * the rider's own best and for no ghost. Set and cleared with `ghostRef`.
   */
  const ghostRiderRef = useRef<string | undefined>(undefined);
  /**
   * How much scenery the current rung allows — #245.
   *
   * ⚠️ **A ref rather than the `qualityLevel` state, for the same reason the
   * loop below does not depend on it.** That effect is deliberately not
   * re-run on a rung change, so the level it closes over is the one the
   * ride started at — reading `qualitySettings(qualityLevel).scatterItems`
   * inside `tick` would hand `sceneFrame` the target rung's budget for the
   * whole ride and every test of it would pass. The effect that tells the
   * renderer about the new rung is the one place the two are kept together.
   */
  const scatterItemsRef = useRef<number>(qualitySettings(INITIAL_QUALITY.level).scatterItems);
  /**
   * The rung's structure budget — #460 — held the way {@link scatterItemsRef}
   * is and for its reason.
   */
  const structureItemsRef = useRef<number>(qualitySettings(INITIAL_QUALITY.level).structureItems);
  /**
   * How many people the rung draws — #1541 — held the way
   * {@link scatterItemsRef} is and for its reason.
   */
  const peopleRef = useRef<number>(qualitySettings(INITIAL_QUALITY.level).people);
  /**
   * #4554: whether the rung draws moving cars at all — it draws people and the
   * parked cars. Off, a round's rider is not moved clear of a car nobody sees.
   */
  const roundCarsDrawnRef = useRef<boolean>(
    drawsMovingCars(qualitySettings(INITIAL_QUALITY.level)),
  );
  /**
   * #4642: whether the rung draws the ground cover beside the road, held the
   * way {@link scatterItemsRef} is: off, no frame plans a piece nobody sees.
   */
  const groundCoverRef = useRef<boolean>(drawsGroundCover(qualitySettings(INITIAL_QUALITY.level)));
  /**
   * The rung's frame cap — #476 — held the way {@link scatterItemsRef} is, for
   * the same reason: the loop does not re-run on a rung change.
   */
  const frameCapRef = useRef<number>(qualitySettings(INITIAL_QUALITY.level).frameCap);
  /**
   * #5006: whether this ride's road is a built-in route the realistic world is
   * drawn at a steady 30 on (`presets/presets.ts` §`STEADY_PRESETS`), a room's
   * course included. Settled as the ride begins. @see heldRate
   */
  const steadyRouteRef = useRef(false);
  /**
   * How the race against the ghost ended, once it has — #259.
   *
   * ⚠️ **A ref rather than state, and one frame of memory rather than none.**
   * `ghost-outcome.ts` says why the answer cannot be recomputed from the
   * current state after the fact; what matters here is that it is written in
   * the tick, immediately before the `setState` that causes the render which
   * reads it, so the HUD and the road are describing the same instant. As
   * state it would be a second render per frame for a value that changes once
   * in a ride.
   */
  const outcomeRef = useRef<GhostOutcome | undefined>(undefined);
  /**
   * Whether the attempt {@link outcomeRef} settled was ridden in a draft —
   * #2425, ADR 0066 D-5.1 and D-5.6: latched on the frame the outcome settles,
   * from the simulation's own in-draft metres (`solo-draft.ts`
   * §`draftedRide`), and reset with it at the start of a ride.
   */
  const outcomeDraftedRef = useRef(false);
  /**
   * How far the rider's cranks have turned, in radians — #349.
   *
   * ⚠️ **A ref, for the reason {@link outcomeRef} is one and then some**: this
   * changes on every frame of every pedalling ride, so as state it would be a
   * second render sixty times a second for a number no DOM node shows. It is
   * the one piece of *visual* state this component carries, and it is here
   * rather than in `GameSimulation` because cadence is not a simulation input —
   * the physics integrates power, and a crank angle changes nothing about where
   * the rider is.
   */
  const crankRef = useRef<number>(0);
  /** Whether a cadence reading turned {@link crankRef} on the last frame — #625. */
  const pedallingRef = useRef<boolean>(false);
  /**
   * The cadence that turned {@link crankRef} on the last frame, or `undefined`
   * when the HUD shows none — #1999, what the rider's drawn position is chosen
   * from (`posture.ts`).
   */
  const cadenceRef = useRef<number | undefined>(undefined);
  const lockRef = useRef<ScreenLock>(NO_SCREEN_LOCK);
  /**
   * Whether a press on *Ride* is still on its way to a ride — #509.
   *
   * ⚠️ **The guard against a second press, and it is a ref rather than the
   * `asking` state below on purpose.** `start` awaits a full FTMS control
   * procedure for a `no-control` trainer — bounded at five seconds after the
   * write, and the write can take longer — and until #509 *Ride* stayed live
   * for all of it: a second press ran `start` again, `readTrainer` still said
   * `no-control`, a second Request Control was queued, and two `start`s then
   * raced — two gradient sessions, two simulations, two screen locks with one
   * of them leaked. State would re-render the button `aria-disabled`, which is
   * a promise to a screen reader and nothing to a click, and it could not
   * refuse a press that lands before that render. This refuses in `start`.
   */
  const startingRef = useRef(false);
  /**
   * Whether the trainer has been asked for control and has not yet answered —
   * #509. The picker says so and marks *Ride* unavailable while it is true.
   * The refusal itself is {@link startingRef}; this is what the rider sees.
   */
  const [asking, setAsking] = useState(false);
  /**
   * Whether this component has been unmounted — #509.
   *
   * `start` checks it after each of its awaits and returns rather than
   * carrying on into a component that is gone: `teardown` has already run by
   * then, so a session built or a lock acquired afterwards would be released
   * by nothing. Reset in the effect's body rather than only set in its
   * cleanup, because `main.tsx` mounts under `StrictMode`, which runs the
   * cleanup once on mount and mounts again.
   */
  const unmountedRef = useRef(false);
  const chooseAiPacer = useCallback(
    (value: boolean) => {
      setWithAiPacer(value);
      const offer = props.port?.aiPacer;
      if (!value || offer === undefined) return;
      setAiPacerStatus('asking');
      void offer.pacerStatus().then((status) => {
        // #2835: the AI pacer is on in the ride menu and consented to, so the
        // model is loaded now and not at "Go". Nothing of the rider's is sent.
        if (status.kind === 'offered' && status.consented) void offer.warmPacer();
        if (!unmountedRef.current) setAiPacerStatus(status);
      });
    },
    [props.port],
  );
  const withdrawAiPacer = useCallback(() => {
    const offer = props.port?.aiPacer;
    if (offer === undefined) return;
    setAiPacerStatus('asking');
    void offer.withdrawPacerConsent().then((after) => {
      if (!unmountedRef.current) setAiPacerStatus(after);
    });
  }, [props.port]);
  const consentToAiPacer = useCallback(() => {
    const offer = props.port?.aiPacer;
    const status = aiPacerRef.current.status;
    if (offer === undefined || typeof status !== 'object' || status.kind !== 'offered') return;
    setAiPacerStatus('asking');
    void offer.consentToPacer(status).then((after) => {
      // #2835: consent given with the switch on is the same moment.
      if (aiPacerRef.current.wanted && after.kind === 'offered' && after.consented) {
        void offer.warmPacer();
      }
      if (!unmountedRef.current) setAiPacerStatus(after);
    });
  }, [props.port]);
  /**
   * The gradient control loop, while one is running — #362.
   *
   * ⚠️ **A ref rather than state, and the reason is the same as
   * {@link outcomeRef}'s and then some**: it is written in the tick, sixty times
   * a second, and nothing about the *object* changes. What a screen renders is
   * its `state()`, read during render, which is fresh because the tick's
   * `setState` is what scheduled that render.
   *
   * `undefined` whenever the trainer is not `ready`, which is every ride in a
   * browser with no trainer paired — and that absence is what makes "a machine
   * that does not offer simulation mode is not written to" a property of the
   * construction rather than of a guard somebody has to keep.
   */
  const gradientRef = useRef<GradientSession | undefined>(undefined);
  /**
   * The Delivery round this ride runs, while it runs one — #1816. A ref for
   * {@link gradientRef}'s reason: it is stepped in the tick, and the HUD
   * reads it during the render the tick's `setState` schedules. Set at the
   * press and held for the ride; `undefined` on every ordinary ride.
   */
  const deliveryRef = useRef<DeliveryRide | undefined>(undefined);
  /**
   * The Delivery round this ride asked for and has not yet begun — #2392, the
   * owner's ruling of 2026-11-08 on #2362: a round on a realistic ride does
   * not count its first house until the realistic world has loaded or has
   * failed to load, so no house is scored or missed in the stylised world drawn
   * while the town arrives. Set at the press, for a realistic ride only, and
   * taken once by {@link beginWaitingRound}. ⚠️ Since #4362 a realistic ride
   * waits for its town on the loading screen, before it is built, so the
   * wait this holds is short: the round begins when the view is handed the
   * loaded town, before the ride's first frame — or, failing a view, when
   * `three` fails to arrive, or when the rider starts in the simple world.
   * It begins from where the rider is then (`targets.ts` picks the houses
   * ahead of them), and a ride ended first has begun no round, so its week
   * is as it was.
   */
  const deliveryWaitingRef = useRef<(() => void) | undefined>(undefined);
  /** What is still to be said about the round, offered on every call until said (#1812). */
  const deliveryOwedRef = useRef<DeliveryOwed>(NOTHING_OWED);
  /**
   * #2454: the rider's latest crash in the round — when, by the frame clock,
   * and which side they fall to — while it is drawn (`delivery/crash-look.ts`).
   * A crash during one already drawn does not restart it: the rider is down.
   */
  const crashRef = useRef<DrawnCrash | undefined>(undefined);
  /** #2454: how far into the crash pose the last frame was, for the HUD's "Crashed". */
  const crashShownRef = useRef<number | undefined>(undefined);
  /**
   * #2454's review: the clock a crash is timed on, in ms — the frames the loop
   * ran and nothing else, so a pause, when it does not run, does not use up a
   * crash the rider is down in. The frame clock and the ride's `elapsed` both
   * count the pause.
   */
  const crashClockRef = useRef(0);
  /**
   * The lap race this ride runs, while it runs one — #1906. A ref for
   * {@link deliveryRef}'s reason. Set at the press and held for the ride;
   * `undefined` on every other ride. A ride that ends mid-race has nothing of
   * it to settle (ADR 0060 D-12.2: nothing of a race is kept), and the next
   * press replaces it.
   */
  const lapRaceRef = useRef<LapRaceRide | undefined>(undefined);
  /**
   * The group this ride is ridden in — #3303, ADR 0101: stepped on the
   * simulation's own steps, read for the rider's draft and the drawing.
   * `undefined` on every other ride. @see GroupRideSession
   */
  const groupRideRef = useRef<GroupRideSession | undefined>(undefined);
  /**
   * #3424: the planner a ride's change of the group's target is solved in,
   * off this thread, made at the first press. Its own and not the chooser's
   * (`groupPlanner()`), whose newer wants would stop this one's solve.
   */
  const groupRetargetPlannerRef = useRef<GroupPlanner | undefined>(undefined);
  const groupRetargetPlanner = (): GroupPlanner => {
    groupRetargetPlannerRef.current ??= new GroupPlanner();
    return groupRetargetPlannerRef.current;
  };
  useEffect(
    () => () => {
      groupRetargetPlannerRef.current?.stop();
    },
    [],
  );
  /**
   * Whether a group ride is standing still under a pause the rider made
   * themselves, on the Ride screen before the game, which only a resume ends
   * — #3621, the owner's ruling of 2026-12-03: said, with a control that
   * resumes it. Not for the recorder's automatic pause, which pedalling ends;
   * not while the HUD's own *Pause* holds the ride, whose *Resume* is in
   * view; and not while a resume pressed here is still on its way.
   */
  const groupPausedNotice =
    phase === 'riding' &&
    groupRideRef.current !== undefined &&
    recordingPausedByRider &&
    !resumingRecording;
  useEffect(() => {
    // Through the HUD's one region, once, as it appears (#445).
    if (groupPausedNotice) {
      setAnnouncement(`${GROUP_RIDE_PAUSED_TEXT.label}: ${GROUP_RIDE_PAUSED_TEXT.sentence}`);
    }
  }, [groupPausedNotice]);
  /** #3307: counts the sit-in choices, so one is drawn at once and not on the loop's next frame. */
  const [, setGroupChoices] = useState(0);
  /**
   * #3305: the group ride's cue on the HUD line, for
   * `GROUP_RIDE_CUE_SHOWN_SECONDS` of the group's clock, as {@link pacerSay}
   * is the pacer's; and the cue last offered to the announcer, so each is
   * offered once (`hud/group-ride-hud.ts`). Both follow the ride on its
   * first frame: a new ride's cue is a new object, and its line starts empty.
   */
  const [groupCue, setGroupCue] = useState<string | undefined>();
  const groupCueRef = useRef<string | undefined>(undefined);
  const groupCueOfferedRef = useRef<GroupRideLineShown | undefined>(undefined);
  /**
   * The pull length the last frame read (#3631); `undefined` on a ride with
   * no group. A length that differs is offered to the HUD's live region, once.
   */
  const groupPullSaidRef = useRef<number | undefined>(undefined);
  /**
   * The lap race this ride runs IN A ROOM, while it runs one — #1911: from
   * the room's first frame of a room whose welcome says it is a lap race, to
   * the end of the ride. The room decides it (`lap-race/room-race.ts`); this
   * holds the rider's inputs, what is predicted of them and the drawn offset.
   */
  const roomLapRaceRef = useRef<RoomLapRaceRide | undefined>(undefined);
  /**
   * Whether the rider asked for reduced motion, read at the press: a race's
   * hit is then drawn steady (`lap-race/in-view.ts` §`hitLook`, WCAG 2.3.1),
   * and the chase camera turns more gently (`camera.ts` §`dampedHeading`, #1994).
   */
  const reducedMotionRef = useRef(false);
  /** The throw the rider asked for since the last step that ran, already resolved to a side. */
  const throwAskedRef = useRef<ThrowSide | undefined>(undefined);
  /** Whether the loop is running: a throw asked for while the ride is paused is not taken. */
  const loopRunningRef = useRef(false);
  /**
   * The HUD's throw control hands the ride its throws here — #1810, ADR 0059
   * D-5. It asks for a throw and for nothing else: the side is resolved now,
   * from the round as it stands, and the next simulation step takes it.
   */
  const throwPortRef = useRef<ThrowInputPort>({
    throwParcel: (intent) => {
      const ride = deliveryRef.current;
      if (ride === undefined || !loopRunningRef.current) return;
      // #2931: on a level, a house is behind once the level's own window closes.
      const side = throwSideOn(ride, intent);
      if (side !== undefined) throwAskedRef.current = side;
    },
  });
  /**
   * The HUD's lane keys hand the ride its lane changes here — #1820, #1853.
   * The lane is turned now (`steer.ts` §`steerToward`); where the rider is
   * drawn moves only as the simulation steps it (`ride-round.ts`), so a press
   * while paused, when the loop does not run, is not taken, as a throw is not.
   */
  const steerPortRef = useRef<SteerInputPort>({
    steer: (intent) => {
      if (!loopRunningRef.current) return;
      // #1911: a room's lap race's lane, sent by its next step (`room-race.ts`).
      const inRoom = roomLapRaceRef.current;
      if (inRoom !== undefined) {
        roomLapRaceRef.current = askRoomLane(inRoom, intent);
        return;
      }
      // #1906: a lap race's lane, taken by its next tick (`race-input.ts`).
      const race = lapRaceRef.current;
      if (race !== undefined) {
        lapRaceRef.current = askRaceLane(race, intent);
        return;
      }
      const ride = deliveryRef.current;
      if (ride === undefined) return;
      deliveryRef.current = { ...ride, steer: steerToward(ride.steer, intent) };
    },
  });
  /**
   * A steering controller's handlebar angle hands the round the lane the bars
   * point at here — #1827. Delivery's alone: a lap race steers by lane steps
   * (`steerPortRef`), and the angle is not handed to one. Not taken while
   * paused, as a lane key's press is not.
   */
  const lanePortRef = useRef<LaneInputPort>({
    steerToLane: (lane) => {
      if (!loopRunningRef.current) return;
      const ride = deliveryRef.current;
      if (ride === undefined) return;
      deliveryRef.current = { ...ride, steer: steerToLane(ride.steer, lane) };
    },
  });
  /**
   * The HUD's item control, its key and a pad hand the ride an item use here
   * — #1901, #1906, ADR 0060 D-5.4: "use the held item", and nothing more.
   * The race's next tick takes it; a press while paused is not taken.
   */
  const itemPortRef = useRef<ItemInputPort>({
    useItem: () => {
      if (!loopRunningRef.current) return;
      // #1911: in a room's lap race, an input the next step sends (`room-race.ts`).
      const inRoom = roomLapRaceRef.current;
      if (inRoom !== undefined) {
        roomLapRaceRef.current = askRoomItem(inRoom);
        return;
      }
      const race = lapRaceRef.current;
      if (race === undefined) return;
      lapRaceRef.current = askRaceItem(race);
    },
  });
  /**
   * The room this ride is in, while it is in one — #782. A ref for
   * {@link gradientRef}'s reason: the loop reads it every frame, and its
   * `status()` is read during the render the tick schedules.
   */
  const roomRef = useRef<RoomConnection | undefined>(undefined);
  /** What the room frame remembers between frames. @see room-ride.ts */
  const roomStateRef = useRef<RoomRideState>(roomRideState());
  /**
   * The room's Discord voice link and when it came (#875), as the tick last
   * read it. ⚠️ **Mirrored in {@link voiceNotice}, state**, because a race
   * holding its rider on the line renders nothing new from the tick (the
   * simulation's state does not change), so a link the room replaced there
   * (#876) would never be drawn from a ref alone. `room-voice.ts`.
   */
  const voiceNoticeRef = useRef<RoomVoiceNotice | undefined>(undefined);
  const [voiceNotice, setVoiceNotice] = useState<RoomVoiceNotice | undefined>(undefined);
  /** The last room frame, for the render the tick schedules. */
  const roomFrameRef = useRef<RoomFrame | undefined>(undefined);
  /** Whether the room's lost connection has been said, so it is said once per loss. */
  const roomLostSaidRef = useRef(false);
  /**
   * Whether this ride in a room has asked for its recording yet — #785, the
   * owner's ruling of 2026-10-14, *"a ride in a room always records"*. Asked
   * ONCE per ride, on the first frame the room has admitted the rider
   * (#1360's review, N6): a room that refuses them starts no recording and
   * puts no saved ride away.
   */
  const roomRecordAskedRef = useRef(false);
  /** The id of the room this ride is in, for the race's start and its result (#785). */
  const roomIdRef = useRef<string | undefined>(undefined);
  /**
   * Whether this rider made that room, and so is the one who starts its race
   * — the owner's ruling of 2026-09-30. Nobody else is offered the control.
   */
  const madeTheRoomRef = useRef(false);
  /** The race's last state said through the HUD's region (#785). */
  const raceSaidRef = useRef<RoomRace['kind'] | undefined>(undefined);
  /** When this device saw the race start, for "Go." on the HUD (#2546). */
  const raceWentAtRef = useRef<number | undefined>(undefined);
  /**
   * How long the rider has been held on a race's line this ride, ms — #2546.
   * The simulation's clock stands still while they are (`simulation.ts`
   * §`holdAt`), so the announcer's clock is the two together: the countdown's
   * first sentence and its "Go." are ten seconds apart on it, as they are on
   * the wall, and "Go." is said at Go rather than a window later.
   */
  const heldOnLineMsRef = useRef(0);
  /**
   * The ride second the gradient session was last sampled on, and when that was
   * by the wall clock — #5056. A pause carries the session's clock on from here,
   * through any pause before it that no frame followed, so it is never behind a
   * second the session has been on: behind, it would date a write too early,
   * and the ride's clock would then let the next one out inside its second.
   * Every sample overwrites it, whichever way the ride's clock went, so a pause
   * is never ahead by an earlier one that a race's line did not count.
   */
  const gradientClockRef = useRef<{ readonly at: number; readonly ms: number } | undefined>(
    undefined,
  );
  /** The other riders the room's frames held at the last look (#784). */
  const ridersSeenRef = useRef<ReadonlySet<number> | undefined>(undefined);
  /**
   * Whether the rider shows and hears their draft (#787,
   * `draft-preference.ts`, on by default since 2026-10-15): read at the start
   * of each ride, like the announcements.
   */
  const draftShownRef = useRef(false);
  /**
   * Whether this ride would have drafted the rider and does not, because the
   * rider chose no draft in *Your ride* (#2967): the HUD's Draft field then
   * reads *Off* and says it was their choice. Set at the start of a ride.
   */
  const draftDeclinedRef = useRef(false);
  /** #2079: the HUD's panels and text size, read as each ride begins. */
  const [hudLayout, setHudLayout] = useState<HudLayoutPreference>(DEFAULT_HUD_LAYOUT);
  /**
   * #2420: the rider's power view, for the announcer — the owner's ruling of
   * 2026-11-09 is that spoken power follows the 3 s / instant choice. A ref,
   * set where {@link hudLayout} is, because the loop reads it every frame.
   */
  const powerViewRef = useRef<HudPowerView>(powerView(DEFAULT_HUD_LAYOUT));
  /** Whether the rider was last told they are in the room's draft (#787, `room-ride.ts` §`draftEvent`). */
  const inDraftRef = useRef(false);
  /**
   * The rider's own power over the race, on this device: summed watt-seconds
   * and seconds while it runs — shown beside their own line of the result and
   * nowhere else (ADR 0028's publication rule; #785).
   */
  const raceWattsRef = useRef({ wattSeconds: 0, seconds: 0 });

  const port = props.port;

  /**
   * What the picker says about the chosen route's corridor — #1539. Shown
   * while choosing, and planned at the press into {@link rideSceneryRef}.
   */
  const [corridorState, setCorridorState] = useState<CorridorState | undefined>(undefined);
  const corridorStateRef = useRef<CorridorState | undefined>(undefined);
  /**
   * The picker's corridor read while one is running, and whether it has ended
   * — #4367. A realistic ride's loading screen waits on it (`begin`), so a
   * ride pressed before its map data arrived is not without it for its whole
   * length. Ended by an answer other than `reading`, or by the read being
   * abandoned; an ended one may stay here, and waits on nothing.
   */
  const corridorReadRef = useRef<PickerRead | undefined>(undefined);
  /**
   * What THIS ride's world is drawn from, planned from its corridor — #1539,
   * #1546, #1549, #1550, #3245 (`late-scenery.ts` §`RideScenery`). Set at the
   * press from whatever was ready then (ADR 0054 D-2.4) and, on a ride whose
   * read was still running, once more when that read is answered (ADR 0116).
   * `undefined` on a ride with no map data.
   */
  const rideSceneryRef = useRef<RideScenery | undefined>(undefined);
  /**
   * #4932: the last ride's scenery as its start planned it, and what from, so
   * a second ride of the same route is not planned again. One ride's, held
   * from its start to the next ride's planning, as {@link rideSceneryRef}
   * always was. `undefined` after a ride that started with no map data.
   */
  const plannedRideRef = useRef<PlannedRide | undefined>(undefined);
  /**
   * #4408: the picker's read that was still running when this ride started,
   * which the ride now owns: its answer is this ride's, and `teardown` stops
   * it. Held to the end of the ride, and `undefined` on a ride with none.
   */
  const lateReadRef = useRef<LateRead | undefined>(undefined);
  // #1552: the corridor THIS ride was given, as it was read, as state so the
  // credit's render and the street map's depend on it explicitly rather than
  // on the ref having been written before `setPhase` re-rendered. #4408: the
  // whole of it, where the world of a ride that got it late leaves a box out.
  const [rideCorridor, setRideCorridor] = useState<WorldCorridor | undefined>(undefined);
  // #2293: whether THIS ride is on a built-in circuit, set beside the one above
  // for the same reason: the credit's render reads it (ADR 0064 D-5.3).
  const [rideOnBuiltIn, setRideOnBuiltIn] = useState(false);
  /**
   * The built-in level the setup was opened on, read in full — #2362, ADR
   * 0065: from `GamePort.loadDeliveryLevel`, with the routes, and only when
   * the address names a `level:` route (the Delivery picker's link). Its
   * route is a card in the chooser and its corridor is its own file's
   * (`levels.ts` §`levelCorridor`, D-2.4): no archive, no store. Never in
   * {@link routes}, and no level is offered as a room's course (ADR 0115 D-6).
   */
  const [level, setLevel] = useState<
    | { readonly file: LevelFile; readonly route: RidableRoute; readonly corridor: WorldCorridor }
    | undefined
  >(undefined);
  /**
   * The address's route as the screen opened, which names the level to read —
   * and since #2395 as the address last named it while choosing: a `route=`
   * changed on the open screen (a hash change, no reload) re-reads the level
   * and re-picks its card, as a link from the picker does.
   */
  const [openedOn, setOpenedOn] = useState(picked);
  /** {@link openedOn} as the listener below last set it, which it reads without re-subscribing. */
  const addressRoute = useRef(openedOn);
  useEffect(() => {
    if (phase !== 'choosing') return;
    const onAddress = (): void => {
      const named = gameRouteFromHash(globalThis.location.hash);
      if (named === undefined) return;
      if (named !== addressRoute.current) {
        addressRoute.current = named;
        // #2395's review: back to the chooser's loading state until the
        // address's level is read, as on the first open. Left as it was, the
        // level read before stayed the first card while the new one was read,
        // so *Ride* named it, and a press rode it, under an address naming another.
        setRoutes(undefined);
        setOpenedOn(named);
      }
      setPicked(named);
    };
    globalThis.addEventListener('hashchange', onAddress);
    return () => {
      globalThis.removeEventListener('hashchange', onAddress);
    };
  }, [phase]);

  useEffect(() => {
    if (port === undefined) {
      setRoutes([]);
      return;
    }
    let cancelled = false;
    // #2293: the built-in circuits with the routes, so a rider with none of
    // their own sees the circuits at once rather than an empty chooser that
    // fills a moment later. A circuit that cannot be read costs the circuits
    // and never the rider's routes.
    const builtIn = (port.listCircuits?.() ?? Promise.resolve([])).catch(
      (): readonly RidableRoute[] => [],
    );
    // #4335: the built-in presets with them, for the same reason: a rider with
    // no route of their own is offered the suggested first ride at once.
    const presetsRead = (port.listPresets?.() ?? Promise.resolve([])).catch(
      (): readonly PresetCard[] => [],
    );
    // #2362: the level the Delivery picker opened this on, read with the
    // routes for the same reason, so its card is there when the chooser is.
    const levelId = openedOn === undefined ? undefined : levelOfRouteId(openedOn);
    // #2363, ADR 0065 D-9.1: a level still locked on this device is not read,
    // so an address typed by hand rides no round the picker would not offer.
    const levelRead = (
      levelId === undefined
        ? Promise.resolve(undefined)
        : (port.listDeliveryLevels?.() ?? Promise.resolve([])).then((listed) => {
            const order = listed.map((each) => each.id);
            // A level the listing does not name has no place in the order, so
            // nothing says it is open: it is not read (fails closed).
            return !order.includes(levelId) ||
              levelStanding(order, readLevelProgress(keptStorage()), levelId).state === 'locked'
              ? undefined
              : (port.loadDeliveryLevel?.(levelId) ?? Promise.resolve(undefined));
          })
    ).catch((): undefined => undefined);
    void Promise.all([port.listRoutes(), builtIn, levelRead, presetsRead]).then(
      ([found, circuitsFound, levelFound, presetsFound]) => {
        if (!cancelled) {
          setCircuits(circuitsFound);
          setPresets(presetsFound);
          setLevel(
            levelFound === undefined
              ? undefined
              : {
                  file: levelFound,
                  route: levelRoute(levelFound),
                  corridor: levelCorridor(levelFound),
                },
          );
          setRoutes(found);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [port, openedOn]);

  // #2896: the open-world session, opened on the start the picker handed
  // over and stopped when this screen goes. Its first view becomes a card,
  // chosen; a start it could not ride is said, in words naming no place.
  const openWorldSessions = port?.openWorld;
  useEffect(() => {
    if (openWorldStart === undefined || openWorldSessions === undefined) return;
    // #3154: on a capture, every street by a placeholder name, on the road and in the prompt.
    const session = openWorldSessions.open(
      openWorldStart,
      captureScene?.openWorld === true ? { streetName: captureStreetName } : undefined,
    );
    openWorldSessionRef.current = session;
    let live = true;
    setOpenWorld({ kind: 'reading' });
    void session.ready.then((ready) => {
      if (!live) return;
      if (ready.kind === 'ready') {
        openWorldRoadRef.current = ready.road;
        setOpenWorld({ kind: 'ready', route: ready.route });
        setPicked(ready.route.id);
      } else if (ready.kind === 'refused') {
        setOpenWorld({ kind: 'refused', refusal: ready.refusal });
      }
    });
    return () => {
      live = false;
      session.stop();
      openWorldRoadRef.current = undefined;
      if (openWorldSessionRef.current === session) openWorldSessionRef.current = undefined;
    };
  }, [openWorldStart, openWorldSessions, captureScene]);
  const openWorldRoutes = openWorld?.kind === 'ready' ? [openWorld.route] : [];

  /**
   * Releases the screen lock and the GL context.
   *
   * ⚠️ Called from the effect's cleanup as well as from "End ride", because a
   * rider who navigates away has ended the ride just as surely as one who
   * pressed the button — and #94's sixth criterion is about the lock being
   * released, not about which path released it. A leaked lock flattens the
   * battery with nothing on screen to explain it.
   */
  const teardown = useCallback(() => {
    // ⚠️ **First**, and before anything else can throw. #362's second half is
    // that a ride which ends on a 9 % wall must not leave the flywheel loaded
    // against whoever gets on the trainer next — `gradient.ts` §`stop` records
    // what that release sends and — measured on hardware, #372 — what it does
    // not do, which is remove the resistance. `stop` is
    // idempotent because this callback runs from the "End ride" button *and*
    // from the effect's cleanup, and a rider who navigates away has ended the
    // ride just as surely as one who pressed the button — validation 0002 L7.
    gradientRef.current?.stop();
    gradientRef.current = undefined;
    // #4362: a ride still on its loading screen ends having started nothing.
    // Its wait is ended, so `begin` returns from it rather than starting the
    // ride. #4375: the files still arriving are aborted unless another ride
    // waits on them (`three-renderer.ts` §`loadRealisticWorldOnce`).
    const neverStarted = worldHeldRef.current !== undefined;
    worldHeldRef.current = undefined;
    // #4351: the ride is over, and links no recording to its route now.
    gameRouteRef.current = undefined;
    // #4375: and the files of a load nobody else waits on stop arriving.
    worldLeaveRef.current?.abort();
    worldLeaveRef.current = undefined;
    worldWaitRef.current?.end({ kind: 'left' });
    worldWaitRef.current = undefined;
    sceneryWaitRef.current = undefined;
    window.clearTimeout(simpleOfferRef.current);
    simpleOfferRef.current = undefined;
    setWorldLoading(undefined);
    // #2896: an open-world ride's reads end with the ride, as they do when
    // the screen is left (the effect that opens the session). After the
    // gradient's release, which is first for #362's reason above.
    openWorldSessionRef.current?.stop();
    // #2712: the AI pacer's ride ends with the ride: no more asks, and the
    // instance's model slot let go, so write-ups held for it start.
    modelPacerRef.current?.director.end();
    modelPacerRef.current = undefined;
    pacerSayRef.current = undefined;
    pacerDoingRef.current = undefined;
    setPacerSay(undefined);
    // #1042: a ride that was on the stage has ended, by *End ride* or by
    // leaving, and the recording under it (if any) keeps how its race against
    // the rider's best ended — the LATCHED answer, never the live gap — for the
    // result card the Ride screen shows when that recording is saved. Only a
    // ride that was on: this also runs when the picker unmounts, and that must
    // not wipe what the last ride settled.
    if (simulationRef.current !== undefined) {
      // #1312: the lap the rider was part-way round is a PART lap of the
      // recording, stated as one and never as a slow lap — or, on the line,
      // nothing but that no lap is open any more.
      // #4362: and no lap at all of a ride that never started, whose line was
      // never crossed.
      const course = courseRef.current;
      if (course !== undefined && !neverStarted) {
        trainerPortRef.current?.courseLine?.(
          courseEndEvent(course, simulationRef.current.state.ride.distance),
        );
      }
      // ⚠️ Another rider's ghost is never a result about the rider's own best
      // (ride-result.ts, ADR 0039 D-2.4): hand nothing, not what it settled.
      trainerPortRef.current?.gameRideEnded(
        ghostRiderRef.current === undefined ? outcomeRef.current : undefined,
        outcomeDraftedRef.current,
      );
      // #785: the race this ride was in, as its room said it, kept with the
      // recording under the ride so it is saved with it on this device —
      // read before the room is left, while the session still holds it.
      // #1360's review (N2): and whether this rider was across the line, for
      // a race left before the room's order came — by the ROOM's own last
      // word on their distance, never this device's odometer (re-review R1,
      // ADR 0028 D-2: the room's position wins).
      // #1364: and, for that rider, their place among the riders the room's
      // newest standings have across the line — the room's word again.
      // #1912: a lap race's line is its last lap's, and the room says when a
      // rider has ridden it — its frame's laps, at the drawn distance (#1909)
      // — rather than one lap of the route's length.
      const lapRoom = roomRef.current?.lapRace();
      const lapsDone = lapRoom?.newest?.riders.get(lapRoom.riderId)?.lapsDone;
      // ⚠️ The standings are the room's word too, and they outlast the lap
      // frame, which a rejoin clears until the next one: a rider they have
      // across the line is across, whatever the frame says.
      const placeAcross = placeAcrossOf(roomRef.current?.standings());
      const race = raceFactOf(
        roomIdRef.current,
        roomRef.current?.race(),
        lapRoom === undefined
          ? acrossTheRoomsLine(roomRef.current, course?.totalDistance)
          : (lapsDone ?? 0) >= lapRoom.config.laps || placeAcross !== undefined,
        placeAcross,
      );
      if (race !== undefined) trainerPortRef.current?.roomRaceEnded?.(race);
      // #2710: a race with AI bots is kept with the recording under the ride
      // (ADR 0071 D-4.4) — once, though this runs from *End ride* and from the
      // effect's cleanup — and its hold on the instance's model let go.
      const solo = lapRaceRef.current;
      const kept = solo === undefined ? undefined : lapRaceRideFact(solo);
      if (kept !== undefined && solo?.model?.rider !== lapRaceKeptRef.current) {
        lapRaceKeptRef.current = solo?.model?.rider;
        trainerPortRef.current?.lapRaceEnded?.(kept);
        void tacticsRef.current?.endTacticsRace();
      }
      // #1816: a round the ride ends first is ended here, counting only the
      // houses the rider has passed (#1857: one not yet reached is neither
      // delivered nor missed), and the week's counts kept for the next ride
      // (#1806, DL11: counts only). A round that ended mid-ride was kept
      // then, in the tick.
      const delivery = deliveryRef.current;
      if (delivery !== undefined && delivery.outcome === undefined) {
        keepDeliveryWeek(keptStorage(), endDeliveryRide(delivery), delivery);
      }
    }
    // #782: leave the room — its socket, its reconnects and its hold on the
    // screen-off service go with the ride.
    roomRef.current?.leave();
    roomRef.current = undefined;
    roomFrameRef.current = undefined;
    roomLapRaceRef.current = undefined;
    // #447: the ride is over, so the audio may stop running — unless a workout
    // is still running on the Ride screen's session, whose tone `rejoin`
    // expects to find awake. Read NOW, not at the start of the ride: the
    // workout may have finished meanwhile. @see trainerPortRef
    const cues = cuesRef.current;
    // #3012: the game sounds let go of the audio on the same terms.
    const effects = effectsRef.current;
    effectsRef.current = undefined;
    if (cues !== undefined || effects !== undefined) {
      const live = trainerPortRef.current?.readTrainer();
      if (live?.kind === 'workout' && live.workoutFinished !== true) {
        cues?.end();
        effects?.end();
      } else {
        cues?.release();
        effects?.release();
      }
    }
    void lockRef.current.release();
    lockRef.current = NO_SCREEN_LOCK;
    viewRef.current?.destroy();
    viewRef.current = undefined;
    // #4709: and a view still being built is built no further.
    if (viewBuildRef.current !== undefined) viewBuildRef.current.stopped = true;
    viewBuildRef.current = undefined;
    simulationRef.current = undefined;
    // #4408: a read this ride took with it, and the planning of its answer, end with the ride.
    lateReadRef.current?.controller.abort();
    lateReadRef.current = undefined;
    // ⚠️ **`outcomeRef` is deliberately NOT cleared here, and `ghostRef` never
    // was.** Both belong to the *ride*, and `start` is where a ride begins —
    // this callback releases resources. Clearing it in both places made each
    // assignment individually invisible: deleting either left the whole suite
    // green, because the other covered for it, which is docs/agents/quality-gate.md §5's "a test
    // that cannot fail is not a test" seen from the implementation's side.
    // There is exactly one way back to the picker (`onEnd`) and exactly one way
    // out of it (`start`), so one reset is the whole of it.
  }, []);

  // #1539: the chosen route's corridor, asked for while the rider chooses and
  // abandoned when they choose another or the screen goes. #4408, ADR 0116: a
  // ride that starts without it takes a read still running with it
  // (`lateReadRef`). The port decides whether anything is requested at all
  // (the world chosen, the tiles switch, the store); this only says which
  // route and when to stop.
  const choosing = phase === 'choosing';
  // #2710: whether AI bots may be offered, asked of the instance each time the
  // chooser is shown. A rider with no instance asks nothing (no port).
  const tacticsPort = props.tactics;
  useEffect(() => {
    if (tacticsPort === undefined || !choosing) return;
    let live = true;
    void tacticsPort.tacticsStatus().then((status) => {
      if (live) setTacticsStatus(status);
    });
    return () => {
      live = false;
    };
  }, [tacticsPort, choosing]);
  const consentToTactics = useCallback(
    (consent: { readonly instance: string; readonly modelAddress: string } | undefined) => {
      if (tacticsPort === undefined) return;
      void (
        consent === undefined
          ? tacticsPort.withdrawTacticsConsent()
          : tacticsPort.recordTacticsConsent(consent)
      ).then((status) => {
        // #3983: a held consent leaves the option as it was, with what to do beside it.
        const problem =
          status.kind === 'unreachable' || status.kind === 'unconfirmed' ? status.kind : undefined;
        setTacticsProblem(problem);
        if (problem === undefined) setTacticsStatus(status);
      });
    },
    [tacticsPort],
  );
  // #2293: a built-in circuit's corridor is read like any route's, under its
  // `circuit:` key (ADR 0064 D-2.2); the chooser's first choice is the
  // rider's first route, or the first circuit when they have none.
  // #2362: and a built-in level's is its own file's, with no request and
  // nothing stored (ADR 0065 D-2.4). A level rides in the realistic world
  // whatever Settings chose (the owner's ruling of 2026-11-08 on PR #2378),
  // so its corridor is always there.
  const levelRoutes = level === undefined ? [] : [level.route];
  const corridorRoute =
    routes === undefined
      ? undefined
      : ([...openWorldRoutes, ...levelRoutes, ...routes, ...presetRoutes, ...circuits].find(
          (route) => route.id === picked,
        ) ??
        routes[0] ??
        // #4335: with none of the rider's own, the preset the chooser offers first.
        firstPreset(presets) ??
        circuits[0]);
  // #3303: the group asked for on the route chosen, or why it cannot be made
  // there; #3423: a speed to suggest from the rider's own solo pace, held to
  // what the group can make there, shown and never put in the box by itself;
  // #3425: the first-ride walkthrough on the same route.
  //
  // #3614: each from the plan's answers as they are KNOWN (`plan-solve.ts`),
  // and never by solving one here: a render asks the speed model nothing.
  // What is not known yet is solved in a worker, one answer per route and
  // speed for as long as the route is held, and each landing renders this
  // again. A change of the size, the kind or the coaching asks nothing, and a
  // newer change stops a solve that is no longer wanted.
  const groupCourse = corridorRoute?.profile;
  const groupPlans = groupPlanner();
  const groupPlansKnown = useSyncExternalStore(
    groupPlans.subscribe,
    groupPlans.version,
    groupPlans.version,
  );
  const groupMade = useMemo(
    () =>
      groupRideSetup(
        {
          on: groupSetup.on,
          speed: groupSetup.speed,
          bots: groupSetup.bots,
          units,
          course: groupCourse,
          level: groupSetup.level,
          fade: groupSetup.fade,
          kind: groupSetup.kind,
          riderPullSeconds: groupSetup.riderPullSeconds,
          pace: groupSoloPace,
        },
        groupPlans.peek,
      ),
    // `groupPlansKnown` is what `peek` reads from: it moves as an answer lands.
    [
      groupSetup.on,
      groupSetup.speed,
      groupSetup.bots,
      groupSetup.level,
      groupSetup.fade,
      groupSetup.kind,
      groupSetup.riderPullSeconds,
      units,
      groupCourse,
      groupSoloPace,
      groupPlans,
      groupPlansKnown,
    ],
  );
  const groupAsked = groupMade.asked;
  const groupSuggested = groupMade.suggested;
  const groupWalkthrough = groupMade.walkthrough;
  useEffect(() => {
    // Off the chooser nothing waits for a plan: a solve under way is stopped
    // and the worker ended, for the ride's length. What is known is kept.
    if (choosing) groupPlans.want(groupMade.wants);
    else groupPlans.stop();
  }, [groupPlans, groupMade, choosing]);
  useEffect(
    () => () => {
      groupPlans.stop();
    },
    [groupPlans],
  );
  useEffect(() => {
    corridorStateRef.current = undefined;
    setCorridorState(undefined);
    if (corridorRoute !== undefined && choosing && corridorRoute.id === level?.route.id) {
      const own: CorridorState = { kind: 'ready', corridor: level.corridor };
      corridorStateRef.current = own;
      setCorridorState(own);
      return;
    }
    if (port?.loadWorldCorridor === undefined || corridorRoute === undefined || !choosing) {
      return;
    }
    // #2896, ADR 0090 D-1: an open-world ride reads its map block by block
    // (`open-world/session.ts`), never as a route's corridor.
    if (isOpenWorldRouteId(corridorRoute.id)) return;
    const controller = new AbortController();
    const read = corridorRead(corridorRoute.id);
    corridorReadRef.current = { read, controller };
    const shown = (next: CorridorState): void => {
      if (controller.signal.aborted) return;
      // #4408: a ride has started without it, and it is that ride's now.
      const late = lateReadRef.current;
      if (late?.read === read) {
        if (next.kind === 'ready') late.takeUp(next.corridor);
        return;
      }
      corridorStateRef.current = next;
      setCorridorState(next);
      // #4367: ready, off or unavailable is the read's answer; a ride waiting
      // on it starts now, with the corridor or without it.
      if (next.kind !== 'reading') read.end();
    };
    void port.loadWorldCorridor(corridorRoute, controller.signal, shown).then(shown);
    return () => {
      if (lateReadRef.current?.read === read) return;
      controller.abort();
      // Abandoned — the screen left, or another route chosen: nothing waits on it.
      read.end();
    };
  }, [port, corridorRoute, choosing, level]);

  // #2422's review: the path an ordinary ride's riders and camera are drawn
  // along (`drawn-line.ts`) is built once per route, about 0.2 s on a 100 km
  // route on a laptop and more on a tablet. Built here, a moment after the
  // rider's choice settles, it is waiting for the ride's first frame rather
  // than stalling it; flicking through the picker builds nothing. Cached
  // against the profile object, which is the one `start` rides. #2470: and
  // only for a ride that reads it — not a lap race — the choices read as the
  // chooser hands them to `start`.
  const warmsPath =
    corridorRoute !== undefined &&
    readsDrawnPath(corridorRoute, {
      delivery:
        props.delivery ??
        ((withDelivery && readRealisticWorldChoice(deviceStorage())) ||
          gameDeliveryFromHash(globalThis.location.hash)),
      lapRace: props.lapRace ?? (withLapRace ? lapRaceChoice : undefined),
      roomId: props.roomId,
    });
  useEffect(() => {
    if (corridorRoute === undefined || !choosing || !warmsPath) return;
    const profile = corridorRoute.profile;
    const timer = window.setTimeout(() => {
      drawnLine(profile);
    }, DRAWN_LINE_WARM_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [corridorRoute, choosing, warmsPath]);

  // #2294: with a Delivery round chosen, every saved route's houses for a
  // round, counted on this device through the same corridor port, one route
  // at a time, while the rider chooses — and abandoned, as the read above
  // is, when a ride starts or the round is switched off. Only with the
  // realistic world chosen, where a round is offered on a saved route (DL6).
  // A built-in level is counted by nothing here: it holds its own round, which
  // the chooser says in either world (#2362, `RoutePicker`'s `level`).
  const coursesWanted =
    choosing && withDelivery && routes !== undefined && readRealisticWorldChoice(deviceStorage());
  useEffect(() => {
    setCourses(undefined);
    const load = port?.loadWorldCorridor?.bind(port);
    if (load === undefined || routes === undefined || !coursesWanted) return;
    const controller = new AbortController();
    setCourses(new Map());
    void countCourses(
      routes,
      load,
      controller.signal,
      (routeId, count) => {
        setCourses((before) => new Map(before).set(routeId, count));
      },
      courseCountsRef.current,
    );
    return () => {
      controller.abort();
    };
  }, [port, routes, coursesWanted]);

  useEffect(() => teardown, [teardown]);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  /** The ride itself, once {@link start} has let the press through. */
  const begin = useCallback(
    async (
      route: RidableRoute,
      ghost: boolean,
      pacer: BotPacerPlan | undefined,
      air: Wind | undefined,
      sitting: RidingPosition,
      riderGhost = false,
      delivery = false,
      lapRace: LapRaceChoice | undefined = undefined,
      groupRide: GroupRideChoice | undefined = undefined,
    ): Promise<void> => {
      // #2982: an open-world ride rides a rolling route of its own from the
      // session's snapped start, whose first view is the card's, and follows
      // it past that view. A card whose session has gone is no ride, and nor
      // is one in a room: a room's road is the room's.
      const onOpenWorld = isOpenWorldRouteId(route.id);
      const openRoad = onOpenWorld ? openWorldRoadRef.current?.() : undefined;
      if (onOpenWorld && (openRoad === undefined || props.roomId !== undefined)) {
        return;
      }
      const profile = openRoad?.view.profile ?? route.profile;
      // #2293, ADR 0064 D-8.1: a built-in circuit is a solo race against bots
      // and nothing else — never a free ride, a preview, a round or a room's
      // ride. A press on one that would not race is refused HERE, before
      // anything is asked of the trainer or drawn, rather than ridden as
      // something the circuit is not offered for.
      const onCircuit = isCircuitRouteId(route.id);
      // #2362, ADR 0065 D-8.1: a built-in level is a solo Delivery round and
      // nothing else, so a press on one is always a round, never in a room,
      // and only on the level this screen read.
      const onLevel = isLevelRouteId(route.id);
      const levelRidden = onLevel && level?.route.id === route.id ? level : undefined;
      if (onLevel && (levelRidden === undefined || props.roomId !== undefined)) {
        return;
      }
      // #4335, ADR 0112 D-8.1: a built-in preset is ridden alone, never as a
      // room's ride (ADR 0060 D-11.3). None is offered in a room (`presets`),
      // and that list is the only way a preset reaches here: the chooser
      // offers no other, a preview rides only the rider's own routes, and a
      // room's Ride rides `room:<id>`.
      const onPreset = isPresetRouteId(route.id);
      const circuitRace = props.lapRace ?? lapRace;
      if (
        onCircuit &&
        (circuitRace === undefined ||
          !profile.loop ||
          props.roomId !== undefined ||
          !lapRaceChoiceRaceable(circuitRace))
      ) {
        return;
      }
      // ⚠️ #400: FIRST, before the first `await` — this line runs inside the
      // rider's press on *Ride*, and after an `await` it would not. A browser
      // refuses audio that starts outside a gesture, silently, so this is
      // where the audio context is made and resumed or it never sounds.
      const soundChoice = readCuePreference(deviceStorage());
      setSound(soundChoice);
      cuesRef.current?.end();
      cuesRef.current = new RideCues(soundsOut ?? sharedCueOutput(), soundChoice);
      cuesRef.current.begin();
      // #3012: and, in the same press, the game sounds of a ride that asks
      // for a round: on by default, muted by the ride's *Mute sounds* and the
      // master (the owner's ruling of 2026-11-29), never by *Menu sounds*.
      // Whether it asks is decided here, as the round below reads it: a level
      // always, never a circuit or the open world (#2293), else the switch.
      const deliveryWanted =
        onLevel ||
        (!onCircuit &&
          !onOpenWorld &&
          // #4335: and never on a preset, which the chooser offers no round on.
          !onPreset &&
          (props.delivery ?? (delivery || gameDeliveryFromHash(globalThis.location.hash))));
      effectsRef.current?.end();
      effectsRef.current = deliveryWanted
        ? new GameEffects(
            soundsOut ?? sharedCueOutput(),
            soundChoice,
            () => readMusicAndMaster(deviceStorage()).masterMuted,
          )
        : undefined;
      effectsRef.current?.begin();
      ghostRiderRef.current = undefined;
      if (captureScene !== undefined) {
        // #3153: a capture races a bundled synthetic best, or nobody — never
        // the rider's own attempts, nor another rider's.
        ghostRef.current = captureScene.ghost === true ? captureGhostTrack() : undefined;
      } else if (riderGhost && !onPreset) {
        // #331: ONE other rider's ghost, in place of the rider's own. Asked
        // for at the press, and never kept: it lives in this ref for this ride.
        const asked: RiderGhostLoad = (await port?.loadRiderGhost?.(route.id)) ?? {
          kind: 'unavailable',
        };
        if (unmountedRef.current) {
          return;
        }
        if (asked.kind !== 'ghost') {
          // The ride does not start: a rider who chose a race is told why on
          // the picker, rather than being given a ride alone.
          cuesRef.current?.end();
          effectsRef.current?.end();
          setRiderGhostProblem(RIDER_GHOST_REFUSAL_TEXT[asked.kind]);
          return;
        }
        setRiderGhostProblem(undefined);
        ghostRef.current = asked.track;
        ghostRiderRef.current = asked.rider;
      } else {
        ghostRef.current = ghost && port !== undefined ? await port.loadGhost(route.id) : undefined;
      }
      // #509: the rider may have left while the ghost loaded. @see unmountedRef
      if (unmountedRef.current) {
        return;
      }
      // ⚠️ **A new ride settles its own result, and this is the only line that
      // makes that true.** `ghost-outcome.ts` returns a settled answer
      // unchanged for ever — that latch is its whole defence against a rider
      // who keeps riding — so a verdict carried over from the last ride is
      // never revisited. A rider who beat their best on one route and then
      // started another would be congratulated on frame one, about an attempt
      // that is no longer loaded: the same false congratulation that module
      // exists to prevent, arriving from the other direction.
      outcomeRef.current = undefined;
      outcomeDraftedRef.current = false;
      setNoticeChoice('auto');
      // #397: a new ride starts silent. The last ride's sentence is not this
      // one's, and a region carrying it at mount would announce it again.
      announcerRef.current = INITIAL_ANNOUNCER;
      setAnnouncement('');
      announcementsRef.current = readAnnouncementPreference(deviceStorage());
      draftShownRef.current = readDraftReadingChoice(deviceStorage());
      // #2079: the rider's panels and text size, as Settings left them.
      const layout = readHudLayout(deviceStorage());
      setHudLayout(layout);
      powerViewRef.current = powerView(layout);
      // #551: a link already lost when the ride starts is on the HUD's line,
      // and is not news — only a link that goes DURING this ride is said.
      sideLostRef.current = sideCameraLost(
        sidePairingRef.current?.currentSideCamera()?.control.sideControlState(),
      );
      // #475: which world this ride asked for, read from the device like every
      // other choice here. A ride starts at the top of its ladder — the
      // realistic one only for a rider who chose it (ADR 0026 D-3) — and the
      // shadow map is not drawn on a realistic ride: its rung is a STYLISED
      // one, and a ride that stepped out of realism because it was hot must
      // land on the stylised top, not on something heavier. ⚠️ #547 made the
      // map the stylised default and deliberately left the realistic world on
      // the contact blob: its rider is `RealisticRiderBelt`, which casts into
      // no map, and ADR 0026 D-6's budget and Part Z's soak were both taken
      // with the blob. Giving it the map is its own measurement.
      // #1906: a lap race is asked for on a loop with no Delivery round. Since
      // #1971 it rides the world the rider chose, the realistic one included,
      // where its frame has its own ceiling (`realistic-budget.ts`
      // §`LAP_RACE_VILLAGE_DRAW_CALLS`, ADR 0060 D-10.2) and the village's 46
      // stays frozen (D-10.3). A ride in a room runs no race (D-7.3, D-8);
      // and nor does a choice that cannot be raced, which is refused
      // HERE, before the trainer is asked or a session made, as an ordinary
      // ride rather than a throw from a ride already begun.
      // #2293: never on a built-in circuit, whatever the address says.
      // (`deliveryWanted` is read at the top of the press, for its sounds: #3012.)
      // #784: the room entered on the picker's panel — but only for a ride
      // started from the panel, on the room's own road: a rider in a room who
      // presses *Ride* on one of their own routes rides it alone. Else the
      // shell's room, which only a test and the browser gate name.
      const entered = enteredRef.current;
      const roomId =
        entered !== undefined && route.id === roomRouteId(entered.roomId)
          ? entered.roomId
          : props.roomId;
      const raceAsked = props.lapRace ?? lapRace;
      const raceChoice =
        raceAsked !== undefined &&
        profile.loop &&
        !deliveryWanted &&
        roomId === undefined &&
        lapRaceChoiceRaceable(raceAsked)
          ? raceAsked
          : undefined;
      // #3303, ADR 0101 D-1: a group ride is a solo ride and one mode of
      // one: never beside a race or a round, and never in a room, whose road
      // and whose `k` are the room's. The chooser hands none on a circuit, a
      // level or the open world, with a workout holding the trainer, or with
      // the draft switched off (`StageChooser.tsx` §`CompanyControl`), and
      // it switches the pacer off with the group on.
      const groupChoice =
        raceChoice === undefined && !deliveryWanted && roomId === undefined ? groupRide : undefined;
      // #2362, the owner's ruling of 2026-11-08 on PR #2378: a built-in level
      // rides in the realistic world for this ride only, whatever Settings
      // chose, and the choice is never written. Where that world cannot load,
      // D-7's fallback below says so, as for any realistic ride.
      const realisticAsked = onLevel || readRealisticWorldChoice(deviceStorage());
      // #4362, the owner's ruling of 2026-12-14: a realistic ride starts in
      // the realistic world, or in the stylised one by the rider's word or
      // D-7's fallback — never in the stylised world with the realistic one
      // swapped in under a running ride (#475's way until then). Stage 1 of the
      // wait (`realistic-start.ts`): the renderer and the world's files, on the
      // loading screen, BEFORE anything below is built, recorded or asked of
      // the trainer. Only where something can draw it: with no renderer the
      // ride starts as it always did, and no loading screen is shown.
      let realistic = realisticAsked;
      pressLoadedRef.current = undefined;
      /** D-7's notice for a ride whose realistic world did not load. */
      let fellBack: string | undefined;
      /** Stage 2's wait, for a ride whose world loaded. */
      let held: WorldWait | undefined;
      /** #4709: the scenery a held ride planned on its loading screen. */
      let plannedOnScreen: RideScenery | undefined;
      /** #4709: that plan, where it was begun beside the file load. */
      let plannedBesideFiles: Promise<RideScenery | undefined> | undefined;
      /** #4709: ends the measure of a held ride's whole load. @see load-marks.ts */
      let loadTimed: (() => void) | undefined;
      /**
       * The corridor ready for this route now (ADR 0054 D-2.4). A preview
       * rides the corridor its picker had ready (@see PreviewAsked.corridor)
       * where its own screen's read has not ended.
       */
      const corridorAtStart = (): WorldCorridor | undefined => {
        const ready =
          corridorStateRef.current?.kind === 'ready'
            ? corridorStateRef.current
            : (preview?.corridor ?? corridorStateRef.current);
        return ready?.kind === 'ready' && ready.corridor.routeId === route.id
          ? ready.corridor
          : undefined;
      };
      // #4645: what a built-in route's own file stands beside it, read from
      // the bundle before anything is planned, so the ride has it from its
      // first frame. A file that does not read leaves the generated scenery.
      // A room's road is a built-in route's own line where the room names one.
      const builtIn = onPreset
        ? route.id
        : roomId === undefined
          ? undefined
          : entered?.builtInCourse;
      steadyRouteRef.current =
        presetsListed.find((card) => card.route.id === builtIn)?.steady === true;
      let composition: Composition | undefined;
      const composed = Promise.resolve(
        realisticAsked && builtIn !== undefined ? port?.composition?.(builtIn) : undefined,
      ).then(
        (read) => {
          composition = read;
        },
        () => undefined,
      );
      /** What of the ride's scenery depends on the ride, in the world it starts in. */
      const sceneryChoiceIn = (realisticWorld: boolean): RideSceneryChoice => ({
        // #3334: wraps of the downtown kit's pieces are planned only for a ride that asked
        // for the realistic world, the one world that draws them.
        facadeKit: realisticWorld,
        // #3245: none on a built-in circuit or level, whose line is ours.
        // ⚠️ `onLevel` names none today without this guard: a level's corridor
        // is its own file's (`levels.ts` §`levelCorridor`), with no street at
        // all. It is kept so ADR 0100 D-2.6's "a built-in level has no labels"
        // does not rest on what a level file happens to hold.
        // #4937: and none on a capture, whose built-in route's streets are real ones.
        streetNames: !onCircuit && !onLevel && captureScene === undefined,
        composition: realisticWorld ? composition : undefined,
      });
      /**
       * #4932: the last ride's scenery, where this ride's would be planned
       * the same. Where it would not, this screen lets that one go here, before
       * this ride's is planned: a city's two at once are half a gigabyte.
       * ⚠️ That frees it only once nothing else holds it, and what a module
       * keeps by the route's profile (`composed-scenery.ts`, `town-trees.ts`,
       * `parapet-mouths.ts`) does for as long as the profile lives: a built-in
       * route's, as long as this screen.
       */
      const plannedBefore = (
        corridor: WorldCorridor | undefined,
        choice: RideSceneryChoice,
      ): RideScenery | undefined => {
        const again =
          corridor === undefined
            ? undefined
            : sceneryAgain(plannedRideRef.current, corridor, route.profile, choice);
        if (again === undefined) {
          plannedRideRef.current = undefined;
          rideSceneryRef.current = undefined;
        }
        return again;
      };
      const loadRenderer = props.renderer;
      if (realisticAsked && loadRenderer !== undefined) {
        const files = worldWait();
        worldWaitRef.current = files;
        // #4709: each part of this load, timed where the browser's tools read it.
        clearLoadParts();
        loadTimed = loadPart('whole');
        const filesTimed = loadPart('files');
        const leave = new AbortController();
        worldLeaveRef.current = leave;
        setWorldLoading({ simpleOffered: false, onlyScenery: false });
        window.clearTimeout(simpleOfferRef.current);
        simpleOfferRef.current = window.setTimeout(() => {
          simpleOfferRef.current = undefined;
          setWorldLoading((shown) =>
            shown === undefined ? shown : { ...shown, simpleOffered: true },
          );
        }, SIMPLE_WORLD_OFFERED_AFTER_MS);
        // #4709: the town's plan begun beside the file load, where the
        // route's map data is here before the files are — the usual case,
        // since the chooser began its read. The plan needs the route and its
        // corridor and nothing of the world's, and at full speed the main
        // thread is idle for more than half of the file load; until this it
        // began only once the files were in. The same steps a slice a task,
        // for a realistic ride, and taken in stage 2 below only for the
        // corridor the ride is given. Stopped by leaving, by *Start in the
        // simple world* and by a load that fails: none of them draws it.
        const stageOneOrTwo = (): boolean =>
          !unmountedRef.current &&
          (worldWaitRef.current === files || (held !== undefined && worldWaitRef.current === held));
        void corridorReadEnded(() => corridorReadRef.current?.read, route.id).then(async () => {
          await composed;
          // A read that ends with no corridor begins nothing: the road takes
          // up what arrives later (#4408). One that ends after this wait is
          // over is stopped before its first step, by `inTasks`' own ask.
          const corridor = corridorAtStart();
          // Left meanwhile, and perhaps riding again: what is kept is not this press's to let go.
          if (corridor === undefined || !stageOneOrTwo()) return;
          const choice = sceneryChoiceIn(true);
          const again = plannedBefore(corridor, choice);
          if (again !== undefined) {
            plannedBesideFiles = Promise.resolve(again);
            return;
          }
          const planTimed = loadPart('plan');
          plannedBesideFiles = inTasks(
            rideScenerySteps(corridor, route.profile, choice),
            () => !stageOneOrTwo(),
          )
            // A plan that throws is planned again in stage 2, and throws there.
            .catch(() => undefined)
            .finally(planTimed);
        });
        // #2289's review: a load that REJECTS takes D-7's fallback too, as a
        // failed one does — and so does a renderer that does not arrive.
        let arrivedRenderer: GameRenderer | undefined;
        void (async () => {
          try {
            const renderer = await loadRenderer();
            arrivedRenderer = renderer;
            // Left, or started in the simple world, while `three` arrived:
            // the world's files are never asked for. ⚠️ The `three` chunk's
            // `import()` itself has no abort. Once the files are asked for,
            // leaving aborts `leave`, and the load's requests are aborted
            // when no other ride waits on them (#4375); *Start in the simple
            // world* does not, and that world is kept for the visit.
            if (worldWaitRef.current !== files) return;
            const outcome = await renderer.loadRealisticWorld(leave.signal, props.bicyclePaint);
            // PR #4402's review: left, or started in the simple world, while
            // the world arrived — this run's screen is gone, and the offer
            // below must not land on a later ride's.
            if (worldWaitRef.current !== files) return;
            // #4367: and the route's map data, whose read the chooser began
            // and which runs on under this screen. A ride starts with what is
            // ready (ADR 0054 D-2.4), so one pressed before it arrived had no
            // corridor at its start. A read that answers with none
            // starts the ride at once, and one is waited on only for a world
            // that loaded: the stylised fallback starts as it did.
            if (outcome.loaded) {
              // The owner's ruling of 2026-12-14 on PR #4402: from here the
              // world can start without the corridor, at the rider's word.
              // Cleared again as stage 1 ends, below; a read with nothing to
              // wait on ends it at once, so nothing is shown for it.
              sceneryWaitRef.current = files;
              setWorldLoading((shown) =>
                shown === undefined ? shown : { ...shown, onlyScenery: true },
              );
              await corridorReadEnded(() => corridorReadRef.current?.read, route.id);
            }
            files.end(outcome.loaded ? { kind: 'loaded' } : { kind: 'failed', outcome });
          } catch (error: unknown) {
            files.end({
              kind: 'failed',
              outcome: { loaded: false, offline: false, detail: String(error) },
            });
          }
        })();
        const ended = await files.ended;
        filesTimed();
        if (sceneryWaitRef.current === files) sceneryWaitRef.current = undefined;
        // #4375: stage 1 is over, so leaving from here on aborts nothing.
        if (worldLeaveRef.current === leave) worldLeaveRef.current = undefined;
        // #509: the rider may have left while the world arrived. `teardown`
        // ended the wait, and nothing below has started.
        if (unmountedRef.current || ended.kind === 'left' || worldWaitRef.current !== files) {
          return;
        }
        pressLoadedRef.current =
          arrivedRenderer === undefined ? undefined : { renderer: arrivedRenderer };
        if (ended.kind === 'loaded' || ended.kind === 'without-scenery') {
          // Stage 2: the loading screen stays up until the first frame is
          // prepared. *Start without scenery* has done its part: the ride
          // starts with what is ready now, which is none, and takes the
          // corridor up on the road when it arrives (#4408).
          held = worldWait();
          worldWaitRef.current = held;
          // PR #4402's review (WCAG 2.4.3): *Start without scenery* goes and
          // the screen stays, so focus on it moves rather than dropping to
          // the page. When the read answered, to *Start in the simple world*,
          // which stays. When the button was pressed, to the screen's
          // sentence instead (the review of 18d956482): on the simple world's
          // button, a held Enter's repeat would press it and switch the ride.
          if (
            sceneryButtonRef.current !== null &&
            document.activeElement === sceneryButtonRef.current
          ) {
            if (ended.kind === 'loaded') simpleButtonRef.current?.focus();
            else loadingStatusRef.current?.focus();
          }
          setWorldLoading((shown) =>
            shown === undefined ? shown : { ...shown, onlyScenery: false },
          );
          // #4709: the town's plan, here on the loading screen and a slice a
          // task, where it ran in one go in the task that ended the file
          // load: with the load's own end, 1.4 s of a made-up street grid's
          // load with no frame, on a desktop slowed six times. Planned from
          // the corridor the ride below is given, and taken there only for
          // that corridor. Left meanwhile, nothing more is planned and
          // nothing starts. Where the plan was begun beside the file load
          // (above), its end is waited for here and nothing is planned twice.
          const waiting = held;
          const left = (): boolean => unmountedRef.current || worldWaitRef.current !== waiting;
          // #4645: the route's own file, waited for here alone, where the world
          // that draws it is in; and no longer than the rider waits.
          await Promise.race([composed, waiting.ended]);
          if (left()) return;
          const corridor = corridorAtStart();
          if (corridor !== undefined) {
            const begun = plannedBesideFiles === undefined ? undefined : await plannedBesideFiles;
            if (left()) return;
            if (begun?.corridor === corridor) {
              plannedOnScreen = begun;
            } else {
              const choice = sceneryChoiceIn(true);
              plannedOnScreen = plannedBefore(corridor, choice);
              if (plannedOnScreen === undefined) {
                const planTimed = loadPart('plan');
                plannedOnScreen = await inTasks(
                  rideScenerySteps(corridor, route.profile, choice),
                  left,
                );
                planTimed();
              }
            }
            if (left()) return;
          } else if (composition !== undefined) {
            // #4645: and with no map, a built-in route's own planting on the
            // bare ground, which each frame would else stand as it came to it.
            await inTasks(composedSteps(composition, unmappedGround(route.profile)), left);
            if (left()) return;
          }
        } else {
          // D-7's fallback, said; or the rider's own *Start in the simple
          // world*, which is not news to them. The stylised world from the
          // start, either way. #4362's review: the loading screen stays up
          // over the recording's await below and goes as the stage comes up,
          // so the picker does not flash between — unless the trainer must be
          // asked for control, which the picker says (#509, below).
          realistic = false;
          fellBack = ended.kind === 'failed' ? realisticWorldNotice(ended.outcome) : undefined;
          worldWaitRef.current = undefined;
          window.clearTimeout(simpleOfferRef.current);
          simpleOfferRef.current = undefined;
          // #4370's review: and without its *Start in the simple world*,
          // which has nothing left to do while the recording starts.
          setWorldLoading((shown) =>
            shown === undefined ? shown : { simpleOffered: false, onlyScenery: false },
          );
        }
      }
      // #2381, the owner's ruling of 2026-11-08: a game ride is RECORDED by
      // default, through the one way the game starts a recording
      // (`trainer-port.ts` §`recordGameRide`, the ride controller's
      // `recordForRoom`): a recording or paused ride carries on, an idle
      // controller starts one. Nothing is lost by it — *End ride* asks whether
      // to save or discard (#2349). Absent with no ride controller, and on a
      // simulated ride or a preview, which are handed no trainer port
      // (`useSimulatedRide`), so those still record nothing. A ride in a room
      // records once the room lets the rider in (#785, N6), not here.
      // Awaited BEFORE the course line below, so a course's first lap is the
      // recording's. A start that fails or throws leaves the ride unrecorded,
      // as one with no recording was before: the ride still starts.
      // #2381 (the owner's ruling, item 3): a start that fails is SAID, on
      // the HUD's notice cell and once through its one region.
      // #4362: and a realistic ride held for its first frame starts it when
      // the ride starts (below), never on the loading screen.
      let unrecorded: NotRecordedAs | undefined;
      const recorder = props.trainer;
      if (held === undefined && roomId === undefined && recorder?.recordGameRide !== undefined) {
        unrecorded = await recordGameRideAs(recorder);
        // #509: the rider may have left while the recording started. It runs
        // on, as one started on the Ride screen does, which is where it is.
        if (unmountedRef.current) {
          return;
        }
      }
      realisticWantedRef.current = realistic;
      // #623: the rider's kit colour, read at the start of the ride and held
      // for it, like the mass below. A view left from a previous ride is
      // dressed now; a view not yet built is dressed when it is.
      kitColourRef.current = props.kitColour;
      viewRef.current?.setRiderKit(props.kitColour);
      // #2839: and which rider they are drawn as, held for the ride likewise.
      riderBodyRef.current = props.riderBody;
      // #1622: the rider's own day, read ONCE here at the start of a live ride
      // and held for it — never a ghost's or a past activity's, which carry no
      // date into this line. Holidays follow the rider's day; nature follows
      // the ROUTE's hemisphere (owner ruling (a) of 2026-10-24). The view is
      // told when it is built: `teardown` destroys the last ride's, so no view
      // exists here. ⚠️ Guarded: the season is decorative, so a clock or
      // time zone that throws (V8 refuses an `Etc/Unknown` it reported itself)
      // costs the decorations and never the ride — it starts with NO_SEASON.
      try {
        seasonRef.current = seasonOn(
          (props.today ?? deviceToday)(),
          routeHemisphere(profile),
          routeLatitudeMagnitude(profile),
          readHolidayDecorations(deviceStorage()),
        );
      } catch {
        seasonRef.current = NO_SEASON;
      }
      // #2289: a realistic ride does not feed the ladder until its world has
      // arrived and settled. @see quality.ts REALISTIC_SETTLING_SAMPLES
      qualityRef.current = realistic ? ARRIVING_REALISTIC_QUALITY : STYLISED_START;
      realisticWatchRef.current = realistic ? new RealisticWatch() : undefined;
      setQualityLevel(INITIAL_QUALITY.level);
      setRealisticRung(realistic);
      // #4362: D-7's notice from the ride's first second, for a world that did not load.
      setWorldNotice(fellBack === undefined ? undefined : { text: fellBack, from: 0 });
      // #3404: a new ride starts with no fault said of the last.
      setModeEnded(undefined);
      setRideStopped(undefined);
      // #4362: a ride that asked for realism and fell back lands where D-7's
      // fallback always landed — the stylised top, with no map.
      shadowMapRef.current = !realisticAsked && readShadowMapChoice(deviceStorage());
      // #3401: and an iPhone or iPad starts at 0.67 unless it stored its own.
      const device: RenderScaleDevice = {
        shell: shellKind(platformCapacitor()),
        devicePixelRatio: typeof devicePixelRatio === 'number' ? devicePixelRatio : 1,
      };
      renderScaleCapRef.current = startingRenderScaleCap(deviceStorage(), device);
      // #4638: and the Android app, on a screen of that many pixels, smoothed.
      edgeSmoothingRef.current = startingEdgeSmoothing(deviceStorage(), device);
      slopesRef.current = slopesOf(profile);
      slopeAnnouncedRef.current = undefined;
      // ⚠️ **Read at the start of the ride and held for its length**, which is
      // what makes "changing your weight mid-session does not rewrite the ride
      // you are on" true by construction rather than by a rule somebody
      // follows. A rider who is climbing when the number changes does not have
      // the hill they are on get heavier under them, and `simulation.ts`'s
      // determinism — a step count derived from the origin — would be a
      // different claim if its conditions could move.
      //
      // #2425, ADR 0066 D-1, D-6: the solo draft this ride offers the rider
      // (see `soloDraftOf` below), and #2967: whether the rider declined it.
      const offeredDraft = soloDraftOf(
        roomId === undefined && readSoloDraftChoice(deviceStorage()),
        pacer !== undefined && raceChoice === undefined,
        ghostRiderRef.current === undefined ? ghostRef.current : undefined,
        raceChoice !== undefined || groupChoice !== undefined,
      );
      draftDeclinedRef.current = !withDraftRef.current && offeredDraft.soloDraft !== undefined;
      const simulation = new GameSimulation({
        profile,
        // ⚠️ #365: the second half of "nobody ever chose the rider". The mass
        // arrived with #325 and `RideConditions.coefficients` stayed
        // `undefined`, so every ride fell back to `MARTIN_1998_COEFFICIENTS`
        // and every rider was simulated as a track racer in a wind tunnel —
        // about 2.3 mph optimistic at 150 W on the flat. `rider.ts` holds the
        // three positions and the arithmetic.
        conditions: rideConditionsFor(riderMassFor(props.riderMass).mass, sitting),
        // #1971: a race rides without the pacer. The race's own bots are the
        // field, and `LAP_RACE_VILLAGE_DRAW_CALLS` was measured on a frame
        // without one: a pacer kept beside them would be a non-racer `bot`
        // marker the realistic world draws as a body of its own (`scene.ts`,
        // `rider-detail.ts` §`RiderDetail`), one call over the ceiling.
        ...(pacer === undefined || raceChoice !== undefined ? {} : { pacer }),
        // ⚠️ #326: the line that makes `packages/physics`'s entire wind model
        // reachable from a ride. `RideConditions.headwindMetresPerSecond` was
        // plumbed through three packages, spread into the bot's course, and
        // supplied by nobody — so a signed air speed and a `V_a·│V_a│` drag
        // term written specifically so a tailwind could exceed the ground
        // speed had, between them, never seen a value other than zero.
        ...(air === undefined ? {} : { wind: air }),
        // #1992: a simulated ride may start along the road — the same
        // odometer start the demo's group preset uses (#1647), so the world
        // drawn there is the one this ride would have drawn on arriving.
        ...startOf(simulated, profile.totalDistance),
        // #2425, ADR 0066 D-1: a solo ride drafts the rider behind the pacer
        // and their OWN ghost, with the device's switch on (D-6). Never in a
        // room, whose `k` is the room's (D-1.5), never behind another rider's
        // ghost (D-3); in a lap race the `k` is the race's own (ADR 0067 D-3,
        // #2461: `stepLapRaceRide`) and the simulation only keeps the in-draft
        // state for the Draft field and the mark (D-3.7). With the switch off,
        // or with nobody to give a draft, nothing is handed and the ride is
        // today's to the bit.
        // #3303, ADR 0101 D-3.2: and in a group ride the `k` is the line's
        // own, from the one call its bots are ridden at
        // (`stepGroupRideSession`), handed in as a race's is.
        // #2967: and only with the rider's own *Draft* on. Off, the ride is
        // handed nothing, as with the switch off: the rider's `k` is 1 and the
        // ride is the undrafted ride to the bit.
        ...(withDraftRef.current ? offeredDraft : {}),
      });
      simulationRef.current = simulation;
      // #4317: the ride is open for the trainer from here, and only from here:
      // `teardown` says it ended exactly when `simulationRef` is set.
      trainerPortRef.current?.gameRideBegan?.();
      movingCarMemoryRef.current = movingCarMemory();
      compositionRef.current = realistic ? composition : undefined;
      // #4641: the last ride's stored light is not this one's. Asked for below,
      // once it is known what world this ride draws.
      storedShadeRef.current = undefined;
      // #2982: the road this ride reads, from its first frame. @see rideRoadRef
      rideRoadRef.current =
        openRoad === undefined ? { profile, origin: 0 } : { ...openRoad.view, follower: openRoad };
      setRideRoad(rideRoadRef.current);
      // #3013: and its junctions, chosen on the same rolling route.
      // #3058: on the ride's own clock, which a pause stops, as it stops the picture.
      junctionRef.current =
        openRoad === undefined
          ? undefined
          : createJunctionChoice(openRoad.route, () => simulation.state.elapsed);
      junctionSaidRef.current = NO_JUNCTION_ANNOUNCED;
      // #3422: the last ride's offered cue is not this ride's; the strip reads it.
      groupCueOfferedRef.current = undefined;
      // #3631: nor is the last ride's pull length this ride's.
      groupPullSaidRef.current = undefined;
      // #2712, ADR 0072: the AI pacer, on a solo ride with a pacer whose
      // rider switched it on and consented — never in a room, a race or a
      // simulated ride. Every ask is logged with the recording under the ride.
      modelPacerRef.current?.director.end();
      modelPacerRef.current = undefined;
      setAiPacerNotice(undefined);
      const aiPacer = aiPacerRef.current;
      const offer = port?.aiPacer;
      if (
        offer !== undefined &&
        aiPacer.wanted &&
        typeof aiPacer.status === 'object' &&
        aiPacer.status.kind === 'offered' &&
        aiPacer.status.consented &&
        pacer !== undefined &&
        raceChoice === undefined &&
        roomId === undefined &&
        simulated === undefined
      ) {
        // #2712's review: what the log replays with beside it, the same
        // values this simulation was built with, so a replay is this ride's.
        directedGameRides += 1;
        const replayedWith = {
          gameRide: directedGameRides,
          pacerWPerKg: pacer.intensityWattsPerKilogram,
          routeId: route.id,
          position: sitting,
          ...(air === undefined ? {} : { wind: air }),
        };
        modelPacerRef.current = {
          director: new ModelPacer(offer, (record) => {
            trainerPortRef.current?.pacerDecided?.(record, replayedWith);
          }),
          plan: pacer,
          riderMassKilograms: riderMassFor(props.riderMass).mass,
        };
      }
      // #2078: a new ride, a new ring — its clock starts again from nought —
      // and the graph drawn empty from the first frame, so the route panel is
      // the height it will be and nothing moves when the first second lands.
      recentTraceRef.current = createRecentTrace();
      setRecentTrace({ samples: [], written: 0 });
      // #3210: the simulated rider's body starts at rest with the ride, on its
      // road and at the rider's own thresholds.
      inventedSensors?.start(
        (props.now ?? performanceNow)(),
        () => simulation.state.grade,
        ownThresholdsRef.current,
      );
      // #3152: a capture's script and its figures start with the ride.
      if (captureSensors !== undefined) {
        captureSensors.start((props.now ?? performanceNow)());
        const recording = new CaptureRecording();
        captureRecordingRef.current = recording;
        setCaptureFigures({
          seconds: recording.seconds,
          lapSeconds: recording.lapSeconds,
          lapPower: recording.lapAveragePower,
          totals: recording.totals(),
        });
        // #3153: and its log, its scripted presses and its workout's first picture.
        captureLogRef.current = new CaptureLog();
        captureCuesRef.current =
          captureScene === undefined ? undefined : new CaptureCues(captureScene);
        captureTurnedAtRef.current = undefined;
        captureFilmRef.current = captureFilm();
        captureFilmRef.current?.start((props.now ?? performanceNow)());
        setCaptureWorkoutGraph(captureWorkout?.graphAt(0));
      }
      // #1312: the rider is on the line of this course, so a lap begins here
      // — of the RECORDING, if there is one (`trainer-port.ts`
      // §`GameTrainerPort.courseLine`). Beside the simulation, so `teardown`
      // ends exactly the laps this began.
      // #2982: and an open-world ride is no course: it has no line, no lap and
      // no part lap, so the recording under it has none.
      courseRef.current = onOpenWorld ? undefined : profile;
      // #2319: a race lap of this ride is kept on the rider's own loop only.
      const keptBy = props.port;
      bestLapRef.current =
        keptBy?.recordBestLap === undefined ||
        onOpenWorld ||
        onCircuit ||
        onLevel ||
        // #4335: a preset is not the rider's route, so no lap is kept on it.
        onPreset ||
        simulated !== undefined ||
        !profile.loop
          ? undefined
          : {
              route: route.id,
              keep: (id, lap) => keptBy.recordBestLap?.(id, lap) ?? Promise.resolve(),
            };
      lapsDoneRef.current = 0;
      lapProgressSecondRef.current = undefined;
      lapOwedRef.current = undefined;
      setLapNotice(undefined);
      rideNoticeDoneRef.current = false;
      rideNoticeOwedRef.current = undefined;
      // A ride ended under *Lock* unmounts the HUD, which starts the next one off.
      touchLockedRef.current = false;
      setRideNotice(undefined);
      setRideLaps([]);
      // #4362: a ride held for its first frame begins its lap when it starts.
      if (!onOpenWorld && held === undefined) props.trainer?.courseLine?.({ kind: 'started' });
      // ⚠️ #362: the line that makes #90's whole gradient path reachable from a
      // ride. `createSimulationDriver` and `createSimulationWriter` were both
      // written, both unit-tested and both green, and nothing under `apps/`
      // named either — so a rider on a real trainer, on a real route, produced
      // 252 inbound notifications and not one write. The session is built only
      // for a `ready` trainer, so a machine that did not say it accepts
      // simulation parameters is not written to by construction rather than by
      // a guard inside the loop.
      //
      // ⚠️ #503: **the rider's press on Ride is what asks the trainer for
      // control**, and this is the only line in the game that does. Only for a
      // trainer that would take a gradient and has not granted control — a
      // workout's trainer, a machine without simulation mode and one with no
      // control point are never asked, because `readTrainer` decides those
      // first. Never on mount: entering the game screen asks nothing and
      // writes nothing. A refusal is not thrown; the re-read below is what
      // says whether it was granted, and `trainerRoadNotice` says so if not.
      let found = props.trainer?.readTrainer() ?? NO_GAME_TRAINER;
      if (found.kind === 'no-control' && props.trainer !== undefined) {
        // #509: said on the picker for as long as the machine takes to answer.
        // #4362's review: so a ride that is not held — D-7's fallback — takes
        // the loading screen down for it, whose sentence is no longer true. A
        // held ride asks under the screen, its world loaded and not yet shown.
        if (held === undefined) setWorldLoading(undefined);
        setAsking(true);
        try {
          await props.trainer.askForControlOnRide();
        } catch {
          // The ride still starts; the re-read reports `no-control` and the
          // rider is told the hills are not reaching the trainer.
        } finally {
          setAsking(false);
        }
        // #509: the rider may have left while the trainer was being asked.
        // `teardown` has run; a session built now would be stopped by nothing
        // and a lock acquired now released by nothing. If control was granted
        // in that window it is simply kept, which is #372's rule: nothing
        // takes control back after a release, and nothing releases here.
        if (unmountedRef.current) {
          return;
        }
        found = props.trainer.readTrainer();
      }
      setTrainer(found);
      // #445: this ride's notice, for its first frame. @see roadNoticeRef
      const notice = trainerRoadNotice(found, 'riding');
      roadNoticeRef.current =
        notice === undefined ? undefined : `The road is not reaching your trainer: ${notice}`;
      gradientFaultRef.current = undefined;
      easedRef.current = undefined;
      holdSeenRef.current = NOTHING_ANNOUNCED;
      planOfferedRef.current = trainerPortRef.current?.workoutPlanChange?.()?.waiting.revision;
      planDiscardedSaidRef.current = trainerPortRef.current?.workoutPlanDiscarded?.();
      replansOffOwedRef.current = false;
      mayStopSaidRef.current = false;
      // #2381: this ride's own answer, and never the last ride's.
      const sayUnrecorded = (why: NotRecordedAs | undefined): void => {
        setNotRecorded(why);
        notRecordedOwedRef.current =
          why === undefined
            ? undefined
            : `${RIDE_NOT_RECORDED_TEXT.label}: ${RIDE_NOT_RECORDED_TEXT[why]}`;
      };
      sayUnrecorded(unrecorded);
      gradientRef.current =
        found.control === undefined
          ? undefined
          : createGradientSession({
              profile,
              control: found.control,
              // #2899, ADR 0087 D-6.4: on a road whose heights come from the
              // terrain archive the start of the ride is walked, a step from
              // 0 % a second, like every other change the lock cannot prevent.
              ...(openRoad?.realHeights === true ? { walkFrom: gradePercent(0) } : {}),
            });
      // #782: join the room, when this ride has one. After the last await, so a
      // rider who left while the trainer was asked joins nothing. The mass is
      // for the ticket alone (ADR 0028 D-1) and goes nowhere near the renderer.
      roomRef.current?.leave();
      roomRef.current = undefined;
      roomFrameRef.current = undefined;
      roomLapRaceRef.current = undefined;
      roomLostSaidRef.current = false;
      roomRecordAskedRef.current = false;
      raceSaidRef.current = undefined;
      raceWentAtRef.current = undefined;
      heldOnLineMsRef.current = 0;
      gradientClockRef.current = undefined;
      ridersSeenRef.current = undefined;
      inDraftRef.current = false;
      raceWattsRef.current = { wattSeconds: 0, seconds: 0 };
      setRaceOver(undefined);
      setStarting(undefined);
      // #2349: a new ride starts with no question open and nothing said of the last.
      setEndAsk(undefined);
      setEndAtFinish(false);
      setRideEnded(undefined);
      // #784: the room worked out above, before the race was chosen.
      roomIdRef.current = roomId;
      // The panel's room says whether this rider made it — made here, or as
      // the instance answered their join by its code (#948,
      // `net/rooms-port.ts` §`EnteredRoom.madeIt`).
      madeTheRoomRef.current =
        entered !== undefined && entered.roomId === roomId
          ? entered.madeIt
          : props.madeTheRoom === true;
      if (props.room !== undefined && roomId !== undefined && port !== undefined) {
        const sensorsNow = port;
        roomStateRef.current = roomRideState();
        voiceNoticeRef.current = undefined;
        setVoiceNotice(undefined);
        roomRef.current = props.room.join({
          roomId,
          // #784: the room's `welcome.routeRef` must be the route this device
          // fetched and checked for it (`net/rooms-port.ts`), or it is left.
          routeSha256:
            entered !== undefined && entered.roomId === roomId ? entered.routeSha256 : undefined,
          // #4602: the strength the room panel stood at for the room it
          // entered. The session holds it from its first welcome and tells
          // the room — in a group ride that drafts, where the panel offers
          // it; anywhere else it keeps none (`net/room-session.ts`).
          draftStrengthPercent:
            entered !== undefined && entered.roomId === roomId
              ? roomStrengthRef.current
              : undefined,
          // #782's review (N5): the weight the rider DECLARED, or none. A
          // rider with none is not ticketed at a default (ADR 0028 D-1: the
          // room races the declared mass); the room refuses as
          // `no-declared-mass` and the HUD asks for a weight.
          declaredMassKilograms: riderMassFor(props.riderMass).assumed
            ? undefined
            : riderMassFor(props.riderMass).mass,
          sample: () => {
            const now = sensorsNow.readSensors();
            return {
              powerWatts: now.rider.live ? now.rider.power : undefined,
              cadenceRpm: now.cadence.live ? now.cadence.value : undefined,
            };
          },
        });
      }
      // ⚠️ The simulation's own state rather than `atStartLine(profile)`, which
      // is what this used to be. The two agreed about the rider and could not
      // agree about the bot — `atStartLine` takes a profile and knows nothing
      // about a pacer — so the first frame of every paced ride would have drawn
      // no bot and shown a dash where the gap goes. Reading the one object that
      // has the answer is cheaper than teaching a second one to guess it.
      // #1539: the world this ride starts in is drawn from what was ready for
      // this route HERE, at the start (ADR 0054 D-2.4). #4408, ADR 0116: with
      // nothing ready and the read still running, the ride takes the read with
      // it, and its answer up once, past what the rider can see.
      const given = corridorAtStart();
      setRideCorridor(given);
      // #2293, ADR 0064 D-5.3: the road this ride draws is a circuit's line,
      // drawn from OpenStreetMap, so the credit is owed in every world; and
      // #2362, ADR 0065 D-6.5, a level's line and its buildings, the same.
      // #4335, ADR 0112 D-5.3: and a preset's line, the same, in every world.
      // #4590, ADR 0115 D-5: and a room's road, when the room names a
      // built-in course: it is that course's line, read from this bundle.
      setRideOnBuiltIn(
        onCircuit ||
          onLevel ||
          onPreset ||
          (entered?.builtInCourse !== undefined && route.id === roomRouteId(entered.roomId)),
      );
      // #1540, #1546, #1549, #1583, #1633, #3245: the mask every placement
      // rule reads, how built-up each stretch is, every mapped footprint
      // planned, and the route's street names placed, ONCE, here
      // (`late-scenery.ts`) — so no scene frame plans. #1540 states <= 400 ms
      // for a dense town.
      const sceneryChoice = sceneryChoiceIn(realistic);
      // #4709: a held ride planned it on its loading screen, a slice a task;
      // every other ride plans it here, in one go.
      const scenery =
        plannedOnScreen !== undefined && plannedOnScreen.corridor === given
          ? plannedOnScreen
          : (plannedBefore(given, sceneryChoice) ??
            (given && finished(rideScenerySteps(given, route.profile, sceneryChoice))));
      rideSceneryRef.current = scenery;
      plannedRideRef.current = scenery && {
        scenery,
        profile: route.profile,
        choice: sceneryChoice,
      };
      // #4641: asked for as the ride begins, and waited for by nothing: until
      // it comes, or if it never does, the ride draws the device's own light.
      // Only with the route's map planned from the start: the light was worked
      // out with the mapped buildings standing. A ride with no map draws none of
      // them, and one that takes its map up late (#4408) leaves them out for good
      // about where the rider was.
      // #4846: the set for the trees as this ride's own season has them.
      if (realistic && onPreset && rideSceneryRef.current !== undefined) {
        void port?.storedShade?.(route.id, seasonRef.current.nature).then(
          (index) => {
            if (simulationRef.current === simulation) storedShadeRef.current = index;
          },
          () => undefined,
        );
      }
      const running = corridorReadRef.current;
      if (given === undefined && running?.read.routeId === route.id && !running.read.ended) {
        lateReadRef.current = {
          ...running,
          takeUp: (corridor) => {
            prepareLateScenery({
              corridor,
              profile: route.profile,
              choice: sceneryChoice,
              rider: () => simulation.state.ride.distance,
              signal: running.controller.signal,
            })
              .then((scenery) => {
                if (scenery === undefined) return;
                rideSceneryRef.current = scenery;
                setRideCorridor(corridor);
              })
              // A corridor that cannot be planned leaves the ride as it
              // started, without scenery, and nothing is owed to the rider.
              .catch((error: unknown) => {
                console.error(lateSceneryFaultLog(error));
              });
          },
        };
      }
      // #1816: a Delivery round, at the press — solo only (DL9: a ride in a
      // room never runs one), and only where the town has mapped houses to
      // pick from. Its seed is drawn inside `startDeliveryRide` and kept by
      // nothing (DL11); the week and the assist are this device's own.
      // #1818: asked for by the chooser, which offers it only with the
      // realistic world (DL6); and too few houses for the week's round is an
      // ordinary ride the HUD says is one — and keeps nothing, so the week is
      // as it was. A ride in a room runs none, and says nothing of it (DL9).
      // The HUD says which: the houses were read and too few are in reach,
      // or there were no houses to count (the map still being read, a read
      // that failed, offline, the tiles off), which is never "too few".
      const deliveryAsked = deliveryWanted;
      // #3281: the ride's light and weather, settled once here and held for
      // the ride — *Surprise me* seeded by this ride. A round rides in its own.
      rideWeatherRef.current = deliveryAsked
        ? undefined
        : rideWeatherOf(rideLookOf(rideSky, rideSkySeed(route.id, Date.now())));
      deliveryOwedRef.current = NOTHING_OWED;
      throwAskedRef.current = undefined;
      deliveryRef.current = undefined;
      roundTrafficRef.current = undefined;
      // #2454's review: a ride ended while down starts the next one upright.
      crashRef.current = undefined;
      crashShownRef.current = undefined;
      crashClockRef.current = 0;
      deliveryWaitingRef.current = undefined;
      setNoRound(undefined);
      setTownLoading(false);
      // #2392: the round, its houses picked from where the rider is when it
      // begins — at the press on a stylised ride, and once the realistic world
      // has loaded or failed to on a realistic one. @see deliveryWaitingRef
      // #4408, ADR 0116 D-5: from the start's map alone. A corridor taken up
      // later brings scenery and begins no round.
      const atStart = rideSceneryRef.current;
      const buildings = atStart?.buildings;
      const beginRound = (): void => {
        // #2392: the town's wait is over, so its notice goes, and its sentence
        // is no longer owed if it has not been said: it is no longer true.
        setTownLoading(false);
        if (deliveryOwedRef.current.roundOver === TOWN_LOADING_TEXT) {
          deliveryOwedRef.current = NOTHING_OWED;
        }
        // #2392, found on the owner's tablet on 2026-11-09: and wherever else it
        // sits. Handed to the announcer behind a sentence still in its window
        // ("Keep the screen on…"), it waits there and is said after the round
        // has begun; so it is taken back. Already said, the region keeps it
        // until the next cue, 24–40 s on; so the region lets it go.
        announcerRef.current = withdrawPending(announcerRef.current, isTownLoadingEvent);
        setAnnouncement((shown) => (shown === TOWN_LOADING_TEXT ? '' : shown));
        const from = simulation.state.ride.distance;
        deliveryRef.current =
          buildings === undefined
            ? undefined
            : startDeliveryRide({
                buildings,
                profile,
                origin: corridorOrigin(profile),
                riderDistance: from,
                // #1853: the steering starts from the racing line, never from
                // where a level bot or ghost has eased the drawn rider.
                lineOffset: lineOffsetAt(racingLine(profile), from),
                storage: keptStorage(),
                // #3153: a capture scene's seed; every other round draws its own.
                seed: captureScene?.seed,
                // #2362: a level's round is its own houses and its parked cars and bins.
                level:
                  levelRidden === undefined
                    ? undefined
                    : {
                        ...levelRidden.file.round,
                        // #2578: in the weather and light the setup chose.
                        ...chosenSky(levelWeather, levelRidden.file.round),
                        lengthMetres: levelRidden.file.lengthMetres,
                        id: levelRidden.file.id,
                      },
              });
        // #4554: and its traffic, ruled on once from what it placed.
        roundTrafficRef.current =
          deliveryRef.current === undefined || atStart === undefined
            ? undefined
            : deliveryTraffic(
                trafficRoadOf({
                  profile,
                  origin: corridorOrigin(profile),
                  worldCorridor: atStart.corridor,
                  mappedTown: atStart.town,
                }),
                deliveryRef.current,
              );
        // #3153: the round a capture's seed picked, for its log.
        const picked = deliveryRef.current;
        if (picked !== undefined && captureScene?.seed !== undefined) {
          captureLogRef.current?.note({
            kind: 'round',
            seed: captureScene.seed,
            houses: picked.targets.map((target) => Math.round(target.distance)),
          });
        }
        const noRoundText: string | undefined =
          deliveryRef.current !== undefined
            ? undefined
            : buildings === undefined
              ? HOUSES_NOT_READY_TEXT
              : TOO_FEW_HOUSES_TEXT;
        if (noRoundText !== undefined) deliveryOwedRef.current = oweNoRound(noRoundText);
        setNoRound(
          noRoundText === undefined
            ? undefined
            : { text: noRoundText, from: simulation.state.elapsed },
        );
      };
      if (deliveryAsked && roomId === undefined) {
        if (realistic) {
          deliveryWaitingRef.current = beginRound;
          // #2392, the owner's ruling of 2026-11-09: said while the town arrives.
          setTownLoading(true);
          deliveryOwedRef.current = oweNoRound(TOWN_LOADING_TEXT);
        } else beginRound();
      }
      // #1906: a solo lap race, on the line at the press — never in a room
      // (ADR 0060 D-7.3, D-8). Its bots ride the rider's road and air, never
      // the rider's mass (below, it only turns the rider's watts into W/kg for
      // the bots to read); its seed is drawn inside and kept by nothing.
      reducedMotionRef.current =
        typeof globalThis.matchMedia === 'function' &&
        globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const raced = rideConditionsFor(riderMassFor(props.riderMass).mass, sitting);
      lapRaceRef.current =
        raceChoice === undefined
          ? undefined
          : startLapRaceRide({
              choice: raceChoice,
              profile,
              conditions: lapRaceBotConditions(profile, raced),
              riderDistance: simulation.state.ride.distance,
              lineOffset: lineOffsetAt(racingLine(profile), simulation.state.ride.distance),
              storage: keptStorage(),
              // #3153: a capture scene's seed; every other race draws its own.
              seed: captureScene?.seed,
              // #2461, ADR 0067 D-3.4: ADR 0066 D-6's switch reaches the race.
              // On, every racer drafts, the rider included; off, none does.
              draft: readSoloDraftChoice(deviceStorage()),
              // #2967: the rider's own *Draft*. Off, the rider takes no draft
              // from the bots, and the bots still draft each other.
              riderDrafts: withDraftRef.current,
              // #2463: the bots read the rider's power as W/kg, the standings' figure.
              riderMassKilograms: riderMassFor(props.riderMass).mass,
              // #2710: AI bots only when chosen, and only while the instance
              // last said this rider's consent names its model (D-5.2).
              model: raceChoice.aiBots === true && aiBotsConsented(tacticsStatusRef.current),
            });
      // #3303, ADR 0101: a group ride's line, formed up around the rider at
      // the press, on the road this ride reads. Its seed is drawn inside and
      // kept with the ride. Nothing of it is asked of the trainer.
      groupRideRef.current =
        groupChoice === undefined
          ? undefined
          : startGroupRideSession({
              choice: groupChoice,
              profile,
              riderDistance: simulation.state.ride.distance,
              riderSpeed: simulation.state.ride.speed,
            });
      // #3153: the field a capture's seed dealt, for its log.
      const dealt = lapRaceRef.current;
      if (dealt !== undefined && captureScene !== undefined) {
        captureLogRef.current?.note({
          kind: 'race',
          seed: dealt.seed,
          field: dealt.bots.map((bot) => dealt.names[bot.id] ?? bot.id),
        });
      }
      // #2710: a race with AI bots takes the instance's model slot and warms
      // it (D-6.5). Refused, AI bots are not available for this race, and it
      // rides seeded (D-6.3). The race does not wait for the answer.
      const modelRace = lapRaceRef.current?.model;
      const aiBotsLine =
        lapRaceRef.current === undefined ? undefined : lapRaceModelNote(lapRaceRef.current);
      setAiBotsNotice(
        aiBotsLine === undefined ? undefined : { text: aiBotsLine, from: simulation.state.elapsed },
      );
      if (modelRace !== undefined) {
        void tacticsRef.current?.startTacticsRace().then((reply) => {
          const now = lapRaceRef.current;
          if (now?.model?.rider !== modelRace.rider) return;
          const started = startedLapRaceRide(now, reply);
          lapRaceRef.current = started;
          // #2710: refused, the notice says so from now, for its own span.
          const line = lapRaceModelNote(started);
          if (line !== undefined && line !== aiBotsLine) {
            setAiBotsNotice({ text: line, from: simulationRef.current?.state.elapsed ?? 0 });
          }
        });
      }
      setState(simulation.state);
      setChosen(route);
      // #4351: the route the recording is linked to, told on every frame of
      // the ride. Not the open world's card, which is not a route.
      gameRouteRef.current = linkedRouteId(route.id, onOpenWorld);
      // #4362: before the loop's first frame, so that frame is held.
      worldHeldRef.current = held;
      setPhase('riding');
      // A ride that is not held takes the loading screen down in the same render.
      if (held === undefined) setWorldLoading(undefined);
      const lock = (await props.screenLock?.acquire()) ?? NO_SCREEN_LOCK;
      // #509: the same shape one await later. `teardown` has released the
      // placeholder already; this lock would keep the screen awake with
      // nothing on it.
      if (unmountedRef.current) {
        void lock.release();
        return;
      }
      lockRef.current = lock;
      if (held === undefined) return;
      // #4362, stage 2: the loop builds the ride's first frame and prepares
      // the view with it, and ends this wait once it is prepared — or the
      // rider presses *Start in the simple world*, or leaves.
      const ended = await held.ended;
      if (unmountedRef.current || ended.kind === 'left' || worldHeldRef.current !== held) {
        return;
      }
      if (ended.kind === 'simple') {
        // The stylised world's top, as D-7's fallback lands. Nothing is said
        // here: the rider pressed *Start in the simple world*, or, since #4736,
        // the realistic view could not be built and `inOneGo` has said so.
        // Prepared before it is drawn (#2663), and a round waiting for the
        // town begins in it (#2392).
        qualityRef.current = STYLISED_START;
        realisticWatchRef.current = undefined;
        // #4645: the realistic world alone draws the route's own planting.
        compositionRef.current = undefined;
        setQualityLevel(INITIAL_QUALITY.level);
        setRealisticRung(false);
        prepareRoundRef.current += 1;
        preparedViewRef.current = undefined;
        preparingViewRef.current = undefined;
        beginWaitingRound(deliveryWaitingRef);
      }
      // The ride starts: its recording first, and its first lap once that has
      // answered, in the order a ride that was never held starts them.
      if (roomId === undefined && props.trainer?.recordGameRide !== undefined) {
        const why = await recordGameRideAs(props.trainer);
        if (unmountedRef.current || worldHeldRef.current !== held) return;
        sayUnrecorded(why);
      }
      if (!onOpenWorld) props.trainer?.courseLine?.({ kind: 'started' });
      worldHeldRef.current = undefined;
      worldWaitRef.current = undefined;
      window.clearTimeout(simpleOfferRef.current);
      simpleOfferRef.current = undefined;
      setWorldLoading(undefined);
      loadTimed?.();
    },
    [
      port,
      props.screenLock,
      props.riderMass,
      props.kitColour,
      props.riderBody,
      props.bicyclePaint,
      props.today,
      props.trainer,
      props.room,
      props.roomId,
      props.delivery,
      props.lapRace,
      soundsOut,
      simulated,
      captureSensors,
      inventedSensors,
      level,
      levelWeather,
      preview,
      presetsListed,
      rideSky,
    ],
  );

  const start = useCallback(
    async (
      route: RidableRoute,
      ghost: boolean,
      pacer: BotPacerPlan | undefined,
      air: Wind | undefined,
      sitting: RidingPosition,
      riderGhost?: boolean,
      delivery?: boolean,
      lapRace?: LapRaceChoice,
      groupRide?: GroupRideChoice,
    ): Promise<void> => {
      // #509: one press is one ride. @see startingRef
      if (startingRef.current) {
        return;
      }
      startingRef.current = true;
      try {
        // #2982: an open-world ride is ridden alone, on no saved route: no ghost
        // of the rider's or another's, no pacer (whose course is built once,
        // from a road that moves under it, `simulation.ts` §`followRoad`), and
        // no Delivery round, which needs a town's mapped houses.
        const alone = isOpenWorldRouteId(route.id);
        await begin(
          route,
          ghost && !alone,
          alone ? undefined : pacer,
          air,
          sitting,
          riderGhost === true && !alone,
          delivery === true && !alone,
          lapRace,
          alone ? undefined : groupRide,
        );
      } finally {
        startingRef.current = false;
      }
    },
    [begin],
  );

  // PR #2113: a preview starts itself once the routes are read, on the route
  // the picker had chosen — with no ghost, pacer, wind, round or race, and the
  // riding position the picker had. A route gone since is no preview: the
  // ordinary picker comes back.
  const previewStartedRef = useRef(false);
  useEffect(() => {
    if (preview === undefined || routes === undefined || previewStartedRef.current) return;
    previewStartedRef.current = true;
    // #4008: a built-in Delivery level's card is not one of the rider's
    // routes — this screen reads it beside them (`level`) — so a preview of
    // *Morning Round* found nothing here and handed the picker back unasked.
    const route = [...(level === undefined ? [] : [level.route]), ...routes].find(
      (each) => each.id === preview.routeId,
    );
    // #4008: and either way the picker says why, beside the button that was
    // pressed — the press handed it back in silence until then.
    if (route === undefined) {
      onPreviewEnd(PREVIEW_REFUSED.routeGone);
      return;
    }
    // PR #2113's review: a start that throws hands back the picker, rather
    // than leaving *Starting the preview…* with no way off it.
    start(route, false, undefined, undefined, preview.position).catch(() => {
      onPreviewEnd(PREVIEW_REFUSED.failed);
    });
  }, [preview, routes, level, start, onPreviewEnd]);

  // #423. Whether the ride has the screen — @see GameViewProps.onImmersive.
  //
  // ⚠️ The same predicate the render below branches on, written once: a shell
  // told "immersive" while this component was still drawing the route picker
  // would remove the chrome from a *form*, which is the one state of this
  // screen that needs it.
  const onTheStage = phase !== 'choosing' && chosen !== undefined && state !== undefined;
  // #4362: and the loading screen a realistic ride waits on, which is the stage's.
  const immersed = onTheStage || worldLoading !== undefined;
  // #5060: the map host refuses. @see map/MapHostNotice.tsx
  const mapNoticeShown = useRideMapNotice(
    props.mapNotice,
    { riding: onTheStage, elapsed: state?.elapsed ?? 0, seconds: STANDING_NOTICE_SECONDS },
    setAnnouncement,
  );
  const onImmersive = props.onImmersive;
  useEffect(() => {
    if (!immersed || onImmersive === undefined) {
      return;
    }
    onImmersive(true);
    return () => {
      // The cleanup runs when the ride ends AND when the component unmounts,
      // so neither path can leave the shell without its header.
      onImmersive(false);
    };
  }, [immersed, onImmersive]);

  // #2362: whether the chosen card is the level, as the chooser chooses it:
  // the card the address or a press picked, else the first, which is the level.
  const levelPicked =
    phase === 'choosing' &&
    levelCardChosen(level?.route.id, picked, [
      ...openWorldRoutes,
      ...(routes ?? []),
      ...presetRoutes,
      ...circuits,
    ]);
  const onLevelChosen = props.onLevelChosen;
  useEffect(() => {
    if (onLevelChosen === undefined) return;
    onLevelChosen(levelPicked);
    return () => {
      onLevelChosen(false);
    };
  }, [levelPicked, onLevelChosen]);
  // #2579: Delivery's own setup, where a round is offered on the chosen
  // course (the realistic world, or a built-in level: DL6, #2362), as the
  // chooser decides it; and the shell's title follows it.
  const deliveryFocused =
    deliverySetup &&
    phase === 'choosing' &&
    (levelPicked || readRealisticWorldChoice(deviceStorage()));
  const onDeliverySetup = props.onDeliverySetup;
  useEffect(() => {
    if (onDeliverySetup === undefined) return;
    onDeliverySetup(deliveryFocused);
    return () => {
      onDeliverySetup(false);
    };
  }, [deliveryFocused, onDeliverySetup]);

  // The loop. Deliberately the only place `requestAnimationFrame` appears.
  useEffect(() => {
    if (phase !== 'riding' || chosen === undefined || port === undefined) {
      return;
    }
    const clock = props.now ?? (() => performance.now());
    const frameTime = props.frameNow ?? props.now ?? animationFrameTime;
    let frame = 0;
    let lastFrameAt = clock();
    // #3621, the owner's ride of 2026-12-03: a group ride's rider rides none
    // of the time this loop was stopped by the HUD's *Pause*. Without this the
    // first frame after *Resume* owed the simulation the whole pause, it rode
    // up to ten seconds of it at the rider's power in one frame
    // (`simulation.ts` §`MAXIMUM_STEPS_PER_ADVANCE`), and the group, held
    // until the recording has resumed, was left that far behind. Nothing
    // before a ride's first frame.
    // #3693, the owner's ruling of 2026-12-03, "pause means pause everywhere":
    // a solo ride too, whatever its mode. Not a room's, whose clock is the
    // room's (ADR 0038 D-4), and which resumes as it did.
    if (groupRideRef.current !== undefined || roomRef.current === undefined) {
      simulationRef.current?.skipTo(lastFrameAt);
    }
    loopRunningRef.current = true;
    // #476: which animation frames are drawn under the rung's cap, and what the
    // ladder is told about them. @see FramePacer
    // #4362: `let`, because a ride held for its first frame starts with a new one.
    let pacer = new FramePacer();
    // #1994: the chase camera's heading on the last DRAWN frame, and when it
    // was drawn, which `camera.ts` §`dampedHeading` turns from. Undefined until
    // the first, which takes the road's own: a resumed ride starts afresh.
    let cameraHeading: GroundHeading | undefined;
    let cameraHeadingAt = 0;
    // #3045: and how far ahead it looked, which `camera.ts` §`dampedLookAhead`
    // eases toward the frame's, so a turnaround's exit does not pitch the view.
    let cameraLookAhead: number | undefined;
    // #3371: how far toward the group ride's camera, further back and higher,
    // the chase camera is, which `camera.ts` §`easedGroupRideShare` eases
    // toward one on a group ride and nought on every other.
    let cameraGroupShare: number | undefined;
    // #3066: how far the point the camera turned about stood from the drawn
    // rider on the frame before, and, from a U-turn pressed in an open-world
    // ride until `camera.ts` §`pivotDuringUTurn` hands that point back, how
    // far it stood at the press and the ride distance it was pressed at.
    let cameraPivotOff: { readonly x: number; readonly z: number } | undefined;
    let cameraUTurn:
      | { readonly held: { readonly x: number; readonly z: number }; readonly at: number }
      | undefined;
    // #2456: how fast the steered rider is DRAWN moving across the road, and
    // when it was last drawn, which `lane-change-lean.ts` §`dampedSway` follows
    // the steering toward by the wall clock, as the camera's heading is: a
    // lane change turns and leans the bicycle rather than sliding it.
    let steeredSway = 0;
    let steeredSwayAt: number | undefined;

    /** Whether this run of the effect has been cleaned up. @see the renderer's `then` below */
    let cancelled = false;
    const canvas = canvasRef.current;
    const load = props.renderer;
    if (canvas !== null && viewRef.current === undefined && load !== undefined) {
      // Awaited without blocking the loop: the first frames draw nothing and the
      // simulation advances regardless, which is exactly the decoupling
      // `simulation.ts` is about. A rider whose GPU is slow to hand over a
      // context still gets a HUD and a ride.
      // #4362: the renderer the press already loaded, where it loaded one.
      const pressLoaded = pressLoadedRef.current;
      void (pressLoaded === undefined ? load() : Promise.resolve(pressLoaded.renderer)).then(
        (renderer) => {
          // ⚠️ Not after this effect has been cleaned up — found by #475's
          // tests. A rider who ends the ride while `three` is still arriving has
          // had the stage unmounted, and a view built then would hold a GL
          // context on a detached canvas that nothing destroys — and the NEXT
          // ride would find `viewRef` set, build no view of its own, and draw
          // into that detached canvas: a black world. A pause cleans up too, and
          // the resume's own run of this effect builds the view instead.
          if (cancelled) {
            return;
          }
          const rung = (): QualitySettings =>
            rungOf(
              qualityRef.current,
              shadowMapRef.current,
              renderScaleCapRef.current,
              edgeSmoothingRef.current,
            );
          /** Takes a view just built as the ride's, dressed before its first frame. */
          const take = (view: RendererView): void => {
            viewRef.current = view;
            // #623: dressed before its first frame. @see kitColourRef
            view.setRiderKit(kitColourRef.current);
            // #1622: the season this ride started with, not a fresh read.
            view.setSeason(seasonRef.current);
            view.resize(canvas.clientWidth || 320, canvas.clientHeight || 180);
            // #475, #4362: the realistic world, for a ride that asked for it.
            // Its press loaded it on the loading screen (`realistic-start.ts`),
            // so it is handed to the view HERE, before the view's first frame:
            // the first `prepare` (#547) is the realistic world's, no stylised
            // frame is drawn, and the swap #475 made mid-ride is no more. A
            // ride that wanted it and did not get it was started stylised by
            // `begin`, so a realistic ride here always holds a loaded world
            // (a ride with no renderer builds no view at all).
            if (realisticWantedRef.current && qualityRef.current.realistic) {
              // #2289: the ride's first frames upload the world; they are not counted.
              qualityRef.current = realisticWorldArrived(qualityRef.current);
              view.setQuality(
                rungOf(
                  qualityRef.current,
                  shadowMapRef.current,
                  renderScaleCapRef.current,
                  edgeSmoothingRef.current,
                ),
              );
              // #2663's guarantee, kept: a view is prepared with the world it
              // holds before it draws it, and a warm-up of the world it held
              // before readies nothing. No frame has asked one yet; this is
              // defence in depth, and the round any later ask must match.
              prepareRoundRef.current += 1;
              preparedViewRef.current = undefined;
              preparingViewRef.current = undefined;
              // #2392: the town is here, so the round begins from where the rider is.
              beginWaitingRound(deliveryWaitingRef);
            }
          };
          if (viewRef.current !== undefined || viewBuildRef.current !== undefined) {
            return;
          }
          // #4709: a ride held on its loading screen has its view built a
          // part a task, so the screen is painted and its buttons answer
          // meanwhile; the loop builds no frame until the view is here. It is
          // the ride's, not this run's: only `teardown` stops it (the end of
          // the ride, and so the stage unmounting), because a view destroyed
          // half-built takes its canvas's context with it.
          if (worldHeldRef.current !== undefined && renderer.createInParts !== undefined) {
            const build = { stopped: false };
            viewBuildRef.current = build;
            const viewTimed = loadPart('view');
            /**
             * Destroys a view that failed. One that cannot be destroyed
             * either stops nothing that comes after it: the next view is
             * still built and the wait still ended (#4736).
             */
            const letGo = (view: RendererView, context?: 'kept'): void => {
              try {
                view.destroy(context);
              } catch {
                // Nothing more can be done with it.
              }
            };
            /**
             * The view in one go, as every view was until #4709, where it
             * could not be built in parts or taken: the ride is not left
             * without one. #4736: and it is the **simple world's**, said
             * with the sentence a world that did not load is said with. A
             * realistic view built again would most likely fail again, and
             * the failed one has been let go with its canvas's context kept
             * for this one (`port.ts` §`destroy`), so this one draws. Where
             * it fails as well the ride is not left on its loading screen
             * either: it starts as a ride with no renderer does, on its HUD.
             */
            const inOneGo = (): void => {
              if (build.stopped || viewRef.current !== undefined) return;
              if (qualityRef.current.realistic) {
                // The rung `create` is asked for; `begin` does the rest of
                // the step down when the wait ends as `simple`.
                qualityRef.current = STYLISED_START;
                const text = realisticWorldNotice({ loaded: false, offline: false, detail: '' });
                if (text !== undefined) setWorldNotice({ text, from: 0 });
              }
              let view: RendererView | undefined;
              try {
                view = renderer.create(canvas, rung());
                take(view);
              } catch {
                if (view !== undefined && viewRef.current === view) viewRef.current = undefined;
                if (view !== undefined) letGo(view);
              } finally {
                worldHeldRef.current?.end({ kind: 'simple' });
              }
            };
            void renderer
              // #4736: `rung` is asked between parts, so the belts of a world
              // the rider has left for the simple one are built no further.
              .createInParts(canvas, rung(), () => build.stopped, rung)
              .then(
                (view) => {
                  viewTimed();
                  if (viewBuildRef.current === build) viewBuildRef.current = undefined;
                  if (view === undefined) return;
                  if (build.stopped || viewRef.current !== undefined) {
                    view.destroy();
                    return;
                  }
                  try {
                    // *Start in the simple world*, pressed while it was built:
                    // the rung the ride is on now, as a view built now would
                    // be. A renderer that was asked `rung` has done it.
                    if (!qualityRef.current.realistic) view.setQuality(rung());
                    take(view);
                  } catch {
                    // #4736: whole, and it could not be put on its rung or
                    // dressed. Destroyed before another is built on its
                    // canvas, and never left as the ride's.
                    // Its context is kept for that one.
                    if (viewRef.current === view) viewRef.current = undefined;
                    letGo(view, 'kept');
                    inOneGo();
                  }
                },
                () => {
                  // Built in parts it failed, and the renderer has destroyed
                  // what it built (`port.ts` §`createInParts`).
                  if (viewBuildRef.current === build) viewBuildRef.current = undefined;
                  inOneGo();
                },
              );
            return;
          }
          take(renderer.create(canvas, rung()));
        },
        () => {
          // #2392's review: `three` failed to arrive, so no view and no realistic
          // load will ever settle. The round was always allowed to run on the HUD
          // alone, so it begins now rather than being lost for the whole ride.
          if (!cancelled) beginWaitingRound(deliveryWaitingRef);
        },
      );
    }

    // ⚠️ **#423 made this necessary rather than nice.** The canvas used to be
    // `aspect-ratio: 16 / 9` whatever the viewport did, so a rotation changed
    // its size and never its shape, and sizing the renderer once at creation
    // cost some sharpness. It now fills the stage, so turning a tablet from
    // portrait to landscape changes the shape from about 0.6 : 1 to 1.6 : 1 —
    // and a renderer still holding the old aspect draws every circle as an
    // ellipse for the rest of the ride.
    //
    // An observer rather than a read of `clientWidth` inside `tick`: the HUD
    // re-renders every frame, so the document is dirty every frame, and reading
    // a layout property there forces a synchronous layout sixty times a second
    // on the device least able to afford one. `typeof` because jsdom has no
    // `ResizeObserver` and the accessibility suite renders this screen there.
    //
    // ⚠️ **A known limit, stated rather than fixed — #436's review.** This
    // effect returns early unless the ride is `riding` and disconnects in its
    // cleanup, so a rider who PAUSES and then rotates gets no `resize`: the
    // last frame is shown stretched until they resume, when the new observer's
    // first callback corrects it. Hoisting the observer out of this effect is
    // not the repair it looks like. `resize` is three's `setSize`, which
    // resets the canvas's dimensions and so CLEARS the drawing buffer, and
    // nothing draws while paused — it would trade a stretched frame for a
    // blank one. The repair is a view that can redraw its last frame on
    // demand, which the port does not offer today. Validation 0002 Q3 asks the
    // person holding the tablet to look at it.
    const observer =
      canvas === null || typeof ResizeObserver !== 'function'
        ? undefined
        : new ResizeObserver(() => {
            // Skipped while the box is empty — a stage mid-teardown, or a
            // canvas not yet laid out — because a zero height is an aspect
            // ratio of infinity, which three turns into a NaN projection and a
            // black frame.
            if (canvas.clientWidth > 0 && canvas.clientHeight > 0) {
              // #2755: the size the off-screen markers are placed from, kept
              // here so a frame with the pacer in view reads no layout.
              worldSizeRef.current = { width: canvas.clientWidth, height: canvas.clientHeight };
              viewRef.current?.resize(canvas.clientWidth, canvas.clientHeight);
            }
          });
    if (canvas !== null) {
      observer?.observe(canvas);
    }

    /** Whether the room this ride is in is a lap race, as its last frame read it — #5006. */
    let roomIsLapRace = false;
    /**
     * The rate this frame's ride is held to, whatever its rung asks for —
     * #5006: 30 on a built-in route that is steady, while the realistic world
     * is the one drawn; and none on a ride that is STEERED — a lap race, alone
     * or in a room, or a Delivery round — which nobody has tried at 30 (#4670),
     * nor on a capture, which draws every frame of its stepped clock. No
     * built-in route offers a round today (#4335): the day one does, it is here.
     *
     * Read on every frame and from the refs, so a ride that falls back to the
     * stylised world, or whose race ends on a fault, is on its new rate at once.
     */
    const heldRate = (): number =>
      steadyRouteRef.current &&
      qualityRef.current.realistic &&
      lapRaceRef.current === undefined &&
      !roomIsLapRace &&
      deliveryRef.current === undefined &&
      captureRecordingRef.current === undefined
        ? TARGET_FRAMES_PER_SECOND
        : DISPLAY_RATE;

    /**
     * One animation frame of the ride, at the timestamp its callback was
     * handed. Returns whether the loop goes on: it stops when the ride has
     * gone. A throw is {@link tick}'s to answer.
     */
    const rideFrame = (frameAt: number, held = false): boolean => {
      const simulation = simulationRef.current;
      if (simulation === undefined) {
        return false;
      }
      const at = clock();
      // ⚠️ **The frame cap decides whether this animation frame is DRAWN — #476
      // — and nothing else.** Everything the ride itself needs runs on every
      // animation frame as it always has: the simulation advances to now (its
      // step is fixed at 20 Hz and derived from its origin, so how often it is
      // asked cannot move the rider), the cranks turn, the ghost's outcome is
      // settled, the announcer listens and the gradient is sampled — so what is
      // written to a trainer, and when, does not depend on the rung. What a cap
      // skips is the picture: the HUD's re-render and the world's draw.
      // #5006: which on a route held at a steady 30 may be lower than the rung's.
      const paced = pacer.frame(frameTime(frameAt), frameCapRef.current, heldRate());
      // ⚠️ **Read once**, and both halves used: the rider's power drives the
      // simulation and the cadence drives the cranks. Two calls would be two
      // samples of a live sensor on one frame, which is a HUD and a pair of
      // legs describing different instants.
      const sensors = port.readSensors();
      // #785: a race's rider is held on the start line until the ROOM starts
      // the race — its first frame — and the wait is never ridden afterwards
      // (`simulation.ts` §`holdAt`). The trainer is still given the rider's own
      // road's grade at the line: nothing about a room reaches it.
      //
      // #2546: and a solo lap race's rider until its countdown has run out on
      // the ride's own frames — this one included, and a paused ride's none —
      // read as a room's race is, so the hold, the notice and the region are
      // the room's. Never from a room's countdown: a room's rider is held
      // until the room's first frame, whatever this device's clock says.
      const roomRaceNow = roomRef.current?.race();
      const solo = lapRaceRef.current;
      // #4362: and not on a frame of a ride held for its world: it has not started.
      const counted =
        solo === undefined || held ? undefined : countLapRaceDown(solo, lastFrameAt, at);
      if (counted !== undefined) lapRaceRef.current = counted.ride;
      const race =
        roomRaceNow ??
        (counted === undefined ? undefined : countdownRace(counted.ride.countdownLeftMs, at));
      let stepsRun = 0;
      /** Whether this frame stands the rider still, as a pause does (#3621, #3693). */
      let standing = false;
      // #3621: a group ride whose recording is paused, by the rider or by the
      // recorder's auto-pause, stands still, and the rider with it: the group
      // is held below, and a rider stepped meanwhile would ride through it.
      // The frames between the HUD's *Resume* and the recording's own resume
      // are such frames.
      const groupPaused =
        groupRideRef.current !== undefined && trainerPortRef.current?.recordingPaused?.() === true;
      // #3693: and a solo ride stands as a group ride does, under the
      // recorder's auto-pause and through the frames between the HUD's
      // *Resume* and the recording's own. @see soloRideStands
      const soloPaused = soloRideStands(
        { group: groupRideRef.current, room: roomRef.current },
        {
          paused: trainerPortRef.current?.recordingPaused?.() === true,
          byRider: trainerPortRef.current?.recordingPausedByRider?.() === true,
          resuming: resumingRecordingRef.current,
        },
        sensors.rider,
      );
      if (held) {
        // #4362: a ride held for its world has no clock yet. With no origin
        // (`simulation.ts` §`advanceTo` sets it) this keeps the reading and
        // nothing else, so the ride's first second starts when the ride does.
        simulation.skipTo(at, sensors.rider);
        standing = true;
      } else if (heldOnTheLine(race)) {
        // The reading kept for the HUD's Power, and no step run with it.
        simulation.holdAt(at, sensors.rider);
        heldOnLineMsRef.current += Math.max(0, at - lastFrameAt);
      } else if (groupPaused || soloPaused) {
        // The reading kept for the HUD's Power, and no step run with it.
        simulation.skipTo(at, sensors.rider);
        standing = true;
      } else {
        // Go's own frame: held to the instant of Go, and ridden from it.
        if (counted?.heldToMs !== undefined) {
          simulation.holdAt(counted.heldToMs);
          heldOnLineMsRef.current += Math.max(0, counted.heldToMs - lastFrameAt);
        }
        stepsRun = simulation.advanceTo(at, sensors.rider).steps;
      }
      // #2982: an open-world ride's road, followed past its first view. AFTER
      // the step, from where it left the rider, and BEFORE anything below reads
      // a profile, so the simulation, the trainer's grade, the scene and the
      // HUD all read one view on this frame. @see rideRoadRef
      const following = rideRoadRef.current.follower;
      const followed = following?.follow(simulation.state.ride.distance);
      // #3088, the owner's ruling of 2026-11-25: every frame of an open-world
      // ride marks the recording under it, so the saved ride is matched
      // against no segment. Before anything below can record a position.
      // #4362: nothing to the recording before the ride has started.
      if (following !== undefined && !held) trainerPortRef.current?.rodeOpenWorld?.();
      // #4351, ADR 0112 D-8.2: and every frame of a ride on a route links the
      // recording under it to that route, so the saved ride is one of its
      // attempts — a recording started part-way through the ride too.
      const ridingRoute = gameRouteRef.current;
      if (ridingRoute !== undefined && !held) trainerPortRef.current?.rodeRoute?.(ridingRoute);
      if (following !== undefined && followed !== undefined) {
        rideRoadRef.current = { ...followed, follower: following };
        simulation.followRoad(followed.profile, followed.origin);
        // ADR 0087 D-6: a U-turn's grade is walked at 1 % a second; nothing
        // else here changes a grade the rider was sent. `gradient.ts` §`follow`.
        gradientRef.current?.follow(followed.profile, followed.origin, followed.turned);
        if (followed.turned) {
          cameraUTurn = {
            held: cameraPivotOff ?? { x: 0, z: 0 },
            at: simulation.state.ride.distance,
          };
        }
        slopesRef.current = slopesOf(followed.profile);
        setRideRoad(rideRoadRef.current);
      }
      // #3059: where the rider is on the open-world street, to the recording
      // under the ride, so the saved ride carries the streets ridden.
      const ridden = following?.position;
      if (ridden !== undefined && !held) trainerPortRef.current?.rodeAt?.(ridden);
      const road = rideRoadRef.current;
      // The ride as a reader of `road.profile` reads it: its odometer at the
      // view's own distance. The simulation's own state is the ride's.
      const onRoad = alongRoad(simulation.state, road.origin);
      if (roomRaceNow?.kind === 'running') {
        const dt = Math.max(0, (at - lastFrameAt) / 1000);
        const power = sensors.rider.live ? (sensors.rider.power as number) : 0;
        raceWattsRef.current = {
          wattSeconds: raceWattsRef.current.wattSeconds + power * dt,
          seconds: raceWattsRef.current.seconds + dt,
        };
      }
      // #782, #783: the room — a correction toward it when a new frame says
      // so (never backwards, `simulation.ts` §`correctToward`), and the other
      // riders to draw. Nothing here writes to the trainer: the gradient
      // below is still the rider's own road.
      const room = roomRef.current;
      // #785: a ride in a room always records — once the room has let the
      // rider in, and only then (N6). Not awaited: the ride does not wait on
      // the recorder, and a recording that cannot start leaves the ride
      // unrecorded, as a ride with no recording is today (the HUD's moving
      // time a dash).
      // #4362: and not before a ride held for its world has started.
      if (
        room !== undefined &&
        !held &&
        !roomRecordAskedRef.current &&
        room.status().kind === 'joined'
      ) {
        roomRecordAskedRef.current = true;
        void trainerPortRef.current?.recordRoomRide?.();
      }
      // #4591, the owner's ruling of 2026-12-20: the draft strength this
      // frame is ridden at in a room that drafts, to the recording under the
      // ride, so the saved ride says the strength ridden and its range.
      // Nothing here reaches the gradient below or any trainer write. Held
      // for its world or not: the recording takes it only while it records
      // (`controller.ts` §`noteRoomDraftStrength`) — one started on the Ride
      // screen carries on under a held ride — and what it is told then is
      // what the room rides the seat at.
      const strengthRidden = room?.draftStrength();
      if (strengthRidden !== undefined) {
        trainerPortRef.current?.roomDraftStepped?.(strengthRidden.percent);
      }
      // #875: the room's voice link, from its welcome, and when it came — a
      // render scheduled whenever it changes (#876), held on the line or not.
      const voiceNow = voiceNoticeAfter(
        voiceNoticeRef.current,
        room?.status(),
        simulation.state.elapsed,
      );
      if (voiceNow !== voiceNoticeRef.current) {
        voiceNoticeRef.current = voiceNow;
        setVoiceNotice(voiceNow);
      }
      const roomNow =
        room === undefined ? undefined : roomFrame(room, roomStateRef.current, simulation, at);
      roomFrameRef.current = roomNow;
      // #1911: a room that is a lap race, from its first frame — the rider
      // was held on the line until then, so where they stand is the line.
      const roomLap = room?.lapRace();
      roomIsLapRace = roomLap !== undefined;
      if (
        roomLap !== undefined &&
        roomLapRaceRef.current === undefined &&
        roomRaceNow?.kind === 'running'
      ) {
        roomLapRaceRef.current = startRoomLapRace({
          race: roomLap,
          lapLengthMetres: chosen.profile.totalDistance,
          lineOffset: lineOffsetAt(racingLine(chosen.profile), simulation.state.ride.distance),
          nowLocalMs: at,
        });
      }
      // ⚠️ **Before the render and from the same `at`**, so the cranks the
      // frame draws are the cranks that belong to it. `bicycle.ts` holds the
      // rule: they turn exactly when the HUD shows a cadence number, at exactly
      // that number, and a rider with no cadence sensor gets still cranks
      // rather than an invented rate.
      const sinceLastFrame = at - lastFrameAt;
      crankRef.current = advanceCrank(crankRef.current, sensors.cadence, sinceLastFrame / 1000);
      pedallingRef.current = cadenceTurns(sensors.cadence);
      cadenceRef.current = turningCadence(sensors.cadence);
      // ⚠️ Before `setState`, so the render it schedules already has the answer.
      // This is the production consumer `scene.ts` §`ghostFinished` did not have
      // — #259, and the third time in `game/` that something built, exported and
      // unit-tested turned out to be reachable by nobody.
      const settledBefore = outcomeRef.current;
      outcomeRef.current = settleGhostOutcome(
        outcomeRef.current,
        ghostRef.current,
        simulation.state,
      );
      // #2425, ADR 0066 D-5.6: the attempt just settled was drafted when the
      // rider rode at least `DRAFTED_SHARE` of it in the draft — latched now,
      // as the outcome is, and never re-read.
      if (settledBefore === undefined && outcomeRef.current !== undefined) {
        outcomeDraftedRef.current = draftedRide(simulation.state.soloDraft);
      }
      // #2451, ADR 0066 D-5.3: the in-draft state and the road behind it, to
      // the recording under the ride, so the saved ride says it was drafted.
      if (simulation.state.soloDraft !== undefined && !held) {
        trainerPortRef.current?.soloDraftStepped?.(simulation.state.soloDraft);
      }
      // #2712, ADR 0072, and #2835, ADR 0083: the AI pacer — the device
      // decides its intent on the ride's own clock and puts it in force on
      // the simulation at once, then asks the model for a line and never
      // waits for it. It moves the pacer and nothing else: nothing here
      // reaches the gradient below or any trainer write.
      const directed = modelPacerRef.current;
      let pacerArrived: string | undefined;
      if (directed !== undefined) {
        const said = directed.director.frame({
          riddenSeconds: simulation.state.ridden,
          ride: () => ({
            riderSpeed: simulation.state.ride.speed,
            seen: modelPacerInput({
              state: simulation.state,
              plan: directed.plan,
              profile: chosen.profile,
              riderMassKilograms: directed.riderMassKilograms,
              // #2760: what the rider's own sensors say, each left out when
              // it is not live, and a zone only of a threshold they set.
              sensors: {
                power3s: powerAverageRef.current.average,
                trace: recentTraceRef.current.read(),
                cadenceRpm: turningCadence(sensors.cadence),
                heartRateBpm:
                  sensors.heartRate.live && sensors.heartRate.value !== undefined
                    ? sensors.heartRate.value
                    : undefined,
                thresholdPower: ownThresholdsRef.current.power,
                thresholdHeartRate: ownThresholdsRef.current.heartRate,
              },
            }),
          }),
          // ADR 0082: where the pacer is on the road, for the terrain rule.
          terrain: () => modelPacerTerrain(simulation.state, chosen.profile),
          direct: (direction, from) => {
            simulation.directPacer(direction, from);
          },
        });
        pacerArrived = said.arrived;
        pacerDoingRef.current = said.doing;
        // #4004: refused for the rest of the ride, and said so.
        if (said.notice !== undefined) {
          setAiPacerNotice({ text: said.notice, from: simulation.state.elapsed });
        }
        if (said.showing !== pacerSayRef.current) {
          pacerSayRef.current = said.showing;
          setPacerSay(said.showing);
        }
      }
      // #2078: the last ten minutes of power and heart rate, one sample a
      // second of the RIDE's clock (`recent-trace.ts`): a frame that crosses
      // no whole second writes nothing, so the graph changes at most once a
      // second, and a reading that is not live is a gap, never a zero.
      // #2420: the HUD's 3 s power, from the reading the simulation was just
      // advanced with, on the ride's clock. AFTER `advanceTo`, and nothing it
      // says goes back: the physics, the trainer and the recording keep the
      // raw reading in either view (`power-average.ts`).
      powerAverageRef.current.observe(
        simulation.state.elapsed,
        sensors.rider.live ? sensors.rider.power : undefined,
      );
      const traceSecond = sampleSecond(recentTraceRef.current.second, simulation.state.elapsed);
      if (traceSecond !== undefined) {
        const trace = recentTraceRef.current;
        trace.write(traceSecond, {
          power: sensors.rider.live ? sensors.rider.power : undefined,
          heartRate:
            sensors.heartRate.live && sensors.heartRate.value !== undefined
              ? sensors.heartRate.value
              : undefined,
        });
        setRecentTrace({ samples: trace.read(), written: trace.written });
        // #3152: and a capture's recorder figures, from the same second.
        const capture = captureRecordingRef.current;
        if (capture !== undefined) {
          capture.sample(traceSecond, {
            watts: sensors.rider.live ? sensors.rider.power : 0,
            cadence: sensors.cadence.live ? sensors.cadence.value : undefined,
            heartRate: sensors.heartRate.live ? sensors.heartRate.value : undefined,
            speed: simulation.state.ride.speed,
            altitude: elevationAt(road.profile, onRoad.ride.distance),
          });
          setCaptureFigures({
            seconds: capture.seconds,
            lapSeconds: capture.lapSeconds,
            lapPower: capture.lapAveragePower,
            totals: capture.totals(),
          });
        }
        // #3153: and a capture's workout, its trace and where it has got to.
        if (captureWorkout !== undefined) {
          const before = captureWorkout.blockAt(traceSecond - 1);
          const block = captureWorkout.blockAt(traceSecond);
          if (block !== undefined && block !== before) {
            captureLogRef.current?.note({ kind: 'block', block });
          }
          captureWorkout.sample(
            traceSecond,
            sensors.rider.live ? sensors.rider.power : undefined,
            sensors.heartRate.live ? sensors.heartRate.value : undefined,
          );
          setCaptureWorkoutGraph(captureWorkout.graphAt(simulation.state.elapsed));
        }
      }
      if (paced.draw) {
        setState(simulation.state);
      }

      // #4362's review: none of the announcer on a frame held for the
      // realistic world. The ride has not started and its HUD is inert under
      // the loading screen, so a one-shot sentence taken here — the road
      // notice, a fault, a climb ahead — would be marked as said and never
      // heard. Each is offered on the ride's first frame instead.
      if (!held) {
        // #397: the announcer, on the RIDE's clock (`elapsed`, the wall clock:
        // no frame runs while the game is paused, so nothing announces then,
        // and the pause is counted on resume), from the same
        // readings the HUD renders. Pure: its carry-over lives in the ref.
        // #2420: spoken power is the power the HUD shows, 3 s or instant as the
        // rider chose (owner ruling, 2026-11-09), from the same average.
        const readings = hudReadings({
          state: onRoad,
          profile: road.profile,
          cadence: sensors.cadence,
          heartRate: sensors.heartRate,
          units: unitsRef.current,
          shownPower: { view: powerViewRef.current, average: powerAverageRef.current.average },
          // #2982, #2990: an open-world ride goes nowhere in particular, so its
          // "to go" is a dash, which `remainingFrom` reads as nothing to say.
          openEnded: road.follower !== undefined,
        });
        // #399: "to go" is the HUD's own reading, parsed — see `remainingFrom`.
        const remaining = remainingFrom(readings, spokenDistanceUnit(unitsRef.current));
        // #399: a climb or a descent ahead, from the SAME wrapped position the
        // strip and the plan view use (`climb-ahead.ts` says why that matters).
        const slope = slopeEvent(slopeAnnouncedRef.current, {
          slopes: slopesRef.current,
          profile: road.profile,
          distance: onRoad.ride.distance,
          // #1440: the step of the rider's own units nearest the one stored.
          lead: announcementsRef.current.enabled
            ? climbLeadIn(announcementsRef.current.climbLeadMetres, unitsRef.current)
            : 'never',
          units: unitsRef.current,
        });
        slopeAnnouncedRef.current = slope.announced;
        // #445: the trainer's sentences go through the SAME core, so the order in
        // `announce.ts` is the order a rider hears. @see roadNoticeRef
        const events: AnnouncementEvent[] = [];
        // #585: the road notice's frame is the one frame the eased sentence
        // must wait out — see below.
        const noticeThisFrame = roadNoticeRef.current !== undefined;
        if (roadNoticeRef.current !== undefined) {
          events.push({ kind: 'trainer-lost', text: roadNoticeRef.current });
          roadNoticeRef.current = undefined;
        }
        const fault = gradientRef.current?.state().fault;
        if (fault !== gradientFaultRef.current) {
          gradientFaultRef.current = fault;
          if (fault !== undefined) events.push({ kind: 'trainer-lost', text: `Trainer: ${fault}` });
        }
        // #585: a workout's stall rescue, as `workout-fault` — the Ride screen's
        // kind for the same sentence (`ride/RideAnnouncer.tsx`), said when it
        // appears or its reason changes and never when it clears.
        //
        // ⚠️ **Not on the road notice's frame.** A workout that owns the trainer
        // always HAS a road notice, and `announce.ts` DROPS the lower of two
        // events in one call rather than queueing it — so a rescue already in
        // force when the ride starts was compared, recorded as said, and never
        // said. Left for the next frame, it waits for the window instead.
        const eased = easedText(trainerPortRef.current?.workoutRescue());
        if (!noticeThisFrame && eased !== easedRef.current) {
          easedRef.current = eased;
          if (eased !== undefined) {
            events.push({ kind: 'workout-fault', text: `${EASED_SPOKEN_PREFIX}${eased}` });
          } else {
            // Cleared while its sentence was still waiting for the window: take
            // it back, or "Eased" is said after the full target is back (N1).
            announcerRef.current = withdrawPending(announcerRef.current, isEasedAnnouncement);
          }
        }
        // #647: the ride may stop if the screen goes off — offered on every
        // frame until it has been SAID once (@see mayStopSaidRef), never again
        // while it stands, and taken back if the service comes up while the
        // sentence waits. Not on the road notice's frame, for the eased
        // sentence's reason above.
        const mayStop = trainerPortRef.current?.recordingMayStop() ?? false;
        if (!mayStop) {
          mayStopSaidRef.current = false;
          announcerRef.current = withdrawPending(
            announcerRef.current,
            (event) => event.kind === 'screen-off-risk',
          );
        } else if (!noticeThisFrame && !mayStopSaidRef.current) {
          events.push({ kind: 'screen-off-risk', text: RIDE_MAY_STOP_SPOKEN });
        }
        // #2381: this ride is not being recorded — owed until said, once, and
        // not on the road notice's frame, for the eased sentence's reason above.
        if (!noticeThisFrame && notRecordedOwedRef.current !== undefined) {
          events.push({ kind: 'not-recording', text: notRecordedOwedRef.current });
        }
        if (slope.event !== undefined) events.push(slope.event);
        // #551: the side camera's link going, once, when it goes.
        //
        // ⚠️ Two cases where "once" is NONE, both stated rather than fixed
        // (#577's review, finding 6). (a) `announce.ts` holds one pending event
        // and DROPS a lower one rather than queueing it, by design: a climb
        // announced in the same window outranks this and the sentence is not
        // said later, although `sideLostRef` has already recorded the link as
        // gone. (b) While the ride is paused this loop does not run, so a link
        // lost then is said on resume. In both the notice (or, once the pairing
        // has ended, the actions panel's line) is on the screen for a rider who
        // can see it; `docs/validation/0003` is where the spoken half is checked.
        // #782: the room's connection going, said once per loss (`announce.ts` rank 5a′).
        const roomLost = room?.status().kind === 'lost';
        if (roomLost && !roomLostSaidRef.current) {
          roomLostSaidRef.current = true;
          events.push({ kind: 'room-lost', text: ROOM_LOST_SPOKEN });
        } else if (!roomLost) {
          roomLostSaidRef.current = false;
        }
        // #785: the race's countdown, its start and its end, each said once —
        // and on the HUD, re-rendered as it moves (@see setRaceShown).
        // #2546: the same for a solo lap race's countdown and its "Go.", which
        // stands on the HUD for a moment from the frame this device saw it.
        const raced = raceEvent(raceSaidRef.current, race, at);
        // "Go." stands on the HUD, and is said, only for a rider who saw the
        // race held: a rider who joins a room whose race is already running
        // neither sees nor hears one.
        const sawItHeld = raceSaidRef.current === 'waiting' || raceSaidRef.current === 'counting';
        if (raced.said === 'running' && sawItHeld) {
          raceWentAtRef.current = at;
        }
        raceSaidRef.current = raced.said;
        if (raced.event !== undefined && (raced.said !== 'running' || sawItHeld)) {
          events.push(raced.event);
        }
        const raceWords = raceNotice(race, at, madeTheRoomRef.current, raceWentAtRef.current) ?? '';
        if (raceWords !== raceShownRef.current) {
          raceShownRef.current = raceWords;
          setRaceShown(raceWords);
        }
        // #784: a rider joining or leaving the room, with announcements on.
        // The room as it was found is the baseline: nobody "joined" it. So not
        // until the room has sent this rider a frame.
        if (room !== undefined && room.own() !== undefined) {
          const seen = riderEvents(
            ridersSeenRef.current,
            room.others(at).map((rider) => rider.riderId),
          );
          ridersSeenRef.current = seen.seen;
          events.push(...seen.events);
        }
        // #787: into and out of the room's draft, from the HUD's own figure —
        // only with the draft indicator on, and (not in `ALWAYS_SPOKEN`) only
        // with announcements on. Nothing while the room is lost: its last frame
        // is not a draft the rider is in now.
        if (draftShownRef.current && room?.status().kind === 'joined') {
          const drafted = draftEvent(inDraftRef.current, roomNow?.hud.draft);
          inDraftRef.current = drafted.inDraft;
          if (drafted.event !== undefined) events.push(drafted.event);
        } else if (room?.status().kind !== 'joined') {
          // #2426: the shelter mark follows the same state, so it goes with the
          // room. A lost room applies no draft (`RoomSession.draftFactor()` is 1),
          // and the last frame's draft is not one the rider is in now.
          inDraftRef.current = false;
        }
        const side = sidePairingRef.current?.currentSideCamera()?.control.sideControlState();
        const sideLost = sideCameraLostEvent(sideLostRef.current, side);
        sideLostRef.current = sideCameraLost(side);
        if (sideLost !== undefined) events.push(sideLost);
        // #1240: the workout's heart-rate hold, when its sentence changes —
        // `hold-changed`, below every trainer and workout fault, announcements
        // on only, at most once a minute (`workout/hold-text.ts`).
        const holdNow = trainerPortRef.current?.workoutHold?.();
        const holdSaid = holdAnnouncement(
          holdSeenRef.current,
          holdNow === undefined ? undefined : holdSentence(holdNow),
          simulation.state.elapsed,
          undefined,
        );
        holdSeenRef.current = holdSaid.next;
        // Not in `ALWAYS_SPOKEN`: with announcements off the core drops it.
        if (holdSaid.event !== undefined) {
          events.push(holdSaid.event);
        }
        // #1244: an accepted re-plan waiting for the workout's next block —
        // `plan-changed`, below the hold's sentence, announcements on only, once
        // for each accepted move and never in a stretch above threshold
        // (`workout/replan-text.ts`).
        const planNow = trainerPortRef.current?.workoutPlanChange?.();
        const planSaid = planChangeAnnouncement(
          planOfferedRef.current,
          planNow === undefined || planNow.quiet ? undefined : planNow.waiting,
          undefined,
        );
        planOfferedRef.current = planSaid.offered;
        if (planSaid.event !== undefined) {
          events.push(planSaid.event);
        }
        // #1244: a waiting move a pause or a lost trainer discarded — its one
        // sentence, once, through the same kind and the same region.
        const planDiscarded = planDiscardedAnnouncement(
          planDiscardedSaidRef.current,
          trainerPortRef.current?.workoutPlanDiscarded?.(),
          // Only of the move this region was offered. Since #1324 the HUD
          // shows a held move's sentence beside *Keep the plan*, but it was
          // never heard, so it is not said to have been dropped.
          planOfferedRef.current,
        );
        planDiscardedSaidRef.current = planDiscarded.said;
        if (planDiscarded.event !== undefined) {
          events.push(planDiscarded.event);
        }
        // #1329: the answer to *Switch re-plans off*, owed until it is said.
        if (replansOffOwedRef.current) {
          if (announcementsRef.current.enabled) {
            events.push({ kind: 'plan-changed', text: REPLANS_OFF_SAID });
          } else {
            replansOffOwedRef.current = false;
          }
        }
        // #1312: the line of the course. The game says only WHERE it was; the
        // lap that comes back is the recording's own (`recording/laps.ts`): its
        // times, distance and climb are the row the ride's page will list, and
        // its averages are that row's but for a reading still on its way as the
        // line was crossed — and with nothing recording there is no lap, and
        // nothing is said. #2982: an open-world ride is no course, and has no
        // line and no laps (`begin` keeps no {@link courseRef} for one).
        const course = courseRef.current;
        // #4362: a held frame does not reach here (`!held` above), and its
        // odometer is 0 anyway, which crosses no line and has no lap progress.
        const crossed =
          course === undefined
            ? undefined
            : courseLineEvent(course, lapsDoneRef.current, simulation.state.ride.distance);
        if (course !== undefined && crossed !== undefined) {
          lapsDoneRef.current = courseLapsDone(course, simulation.state.ride.distance);
          // #3336, the owner's ruling of 2026-11-26: the end of a point-to-point
          // route is a finish, with *End ride* or *Keep riding* — the end-of-ride
          // question, opened by the line. Asking changes nothing: the ride runs
          // on, on the road `scene.ts` draws on past the end, until it is
          // answered. Never over a question the rider has open already.
          if (!course.loop && endAskRef.current === undefined) {
            setEndAsk('ask');
            setEndAtFinish(true);
            setAnnouncement(
              `${END_RIDE_TEXT.finishLabel} ${endQuestionSentence(trainerPortRef.current)}`,
            );
          }
          // #3153, the review of PR #3160: a capture keeps its laps in memory, as its figures.
          const capture = captureRecordingRef.current;
          const laps =
            capture === undefined
              ? trainerPortRef.current?.courseLine?.(crossed)
              : capture.courseLine(crossed);
          if (capture !== undefined && crossed.kind === 'lap') {
            captureLogRef.current?.note({ kind: 'lap', lap: lapsDoneRef.current });
            setCaptureFigures({
              seconds: capture.seconds,
              lapSeconds: capture.lapSeconds,
              lapPower: capture.lapAveragePower,
              totals: capture.totals(),
            });
          }
          if (laps !== undefined) {
            setRideLaps(laps);
          }
          // #2319: a solo lap race's whole lap of the rider's own loop, offered
          // to the store, which keeps it if it is the fastest. A lap time and
          // nothing else (ADR 0060 D-12.2). Never a simulated rider's, a capture
          // included: `bestLapRef` is unset for one, where the ride begins.
          const best = bestLapRef.current;
          const raceLap =
            best === undefined ||
            crossed.kind !== 'lap' ||
            lapRaceRef.current === undefined ||
            laps === undefined
              ? undefined
              : raceLapToKeep(laps, course.totalDistance);
          if (best !== undefined && raceLap !== undefined) {
            // A lap not kept costs the rider a best time, never the ride.
            void best.keep(best.route, raceLap).catch(() => undefined);
          }
          const summary = laps === undefined ? undefined : lapSummary(laps, unitsRef.current);
          if (summary !== undefined) {
            setLapNotice({
              summary,
              from: simulation.state.elapsed,
              status: !announcementsRef.current.enabled,
            });
            lapOwedRef.current = {
              text: summary.sentence,
              until: simulation.state.elapsed + LAP_NOTICE_SECONDS,
            };
          }
        }
        // #1322: how far round the lap the rider is, once a second of the ride
        // rather than every frame — the recording keeps only the latest, for
        // its next checkpoint, and a flush is seconds apart. After the line's
        // event, so the stretch said is the new lap's and not the old one's end.
        const second = Math.floor(simulation.state.elapsed);
        if (course !== undefined && second !== lapProgressSecondRef.current) {
          lapProgressSecondRef.current = second;
          const progress = courseProgressEvent(course, simulation.state.ride.distance);
          if (progress !== undefined) {
            trainerPortRef.current?.courseLine?.(progress);
          }
        }
        // Said ONCE, and only while its notice is on the HUD: offered on every
        // call until the core says it (a lower event behind a higher one is
        // dropped, `announce.ts` rank 5e), and taken back — waiting or not —
        // once the notice has gone, so a lap is never said late.
        const lapOwed = lapOwedRef.current;
        if (lapOwed !== undefined) {
          if (simulation.state.elapsed < lapOwed.until) {
            events.push({ kind: 'lap-ended', text: lapOwed.text });
          } else {
            lapOwedRef.current = undefined;
            announcerRef.current = withdrawPending(
              announcerRef.current,
              (event) => event.kind === 'lap-ended',
            );
          }
        }
        // #2388: a light ride notice — a riding streak from this device's own
        // rides — once a ride, past the start's own notices, never in a race
        // nor while *Lock* is on. Said once while it is on, as a lap is.
        const racing =
          lapRaceRef.current !== undefined ||
          roomLapRaceRef.current !== undefined ||
          (roomRef.current !== undefined && roomRef.current.race().kind !== 'not-a-race');
        const noticeHeld = rideNoticeHeld({ racing, locked: touchLockedRef.current });
        if (
          !rideNoticeDoneRef.current &&
          !noticeHeld &&
          simulation.state.elapsed >= RIDE_NOTICE_AFTER_SECONDS
        ) {
          const notice = streakNotice(rideStreakRef.current);
          if (notice !== undefined) {
            rideNoticeDoneRef.current = true;
            setRideNotice({
              notice,
              from: simulation.state.elapsed,
              status: !announcementsRef.current.enabled,
            });
            rideNoticeOwedRef.current = {
              text: `${notice.label}: ${notice.text}`,
              until: simulation.state.elapsed + RIDE_NOTICE_SECONDS,
            };
          }
        }
        const noticeOwed = rideNoticeOwedRef.current;
        if (noticeOwed !== undefined) {
          if (simulation.state.elapsed < noticeOwed.until && !noticeHeld) {
            events.push({ kind: 'ride-notice', text: noticeOwed.text });
          } else {
            rideNoticeOwedRef.current = undefined;
            announcerRef.current = withdrawPending(
              announcerRef.current,
              (event) => event.kind === 'ride-notice',
            );
          }
        }
        // #1812: the round's sentences, owed until said (`hud/delivery-announce.ts`);
        // and #1818's one sentence on a ride that asked for a round and has none.
        events.push(...deliveryEvents(deliveryOwedRef.current));
        // #3013: an open-world ride's next junction — its ways as the prompt
        // appears, each change of choice, the lock — owed until said
        // (`hud/junction-text.ts`). Nothing on every other ride.
        // #3058: and what a turn press, or a dead end, says beside it.
        const junctionOffered = junctionEvent(
          junctionSaidRef.current,
          junctionRef.current?.prompt(simulation.state.ride.distance),
          junctionRef.current?.notice(simulation.state.ride.distance),
        );
        junctionSaidRef.current = junctionOffered.announced;
        if (junctionOffered.event !== undefined) events.push(junctionOffered.event);
        // #1906: the lap race's laps, hits, items, place and finish, owed until said.
        // #2546: the announcer's clock is the ride's and the time held on a
        // race's line together. @see heldOnLineMsRef
        const sayAt = simulation.state.elapsed + heldOnLineMsRef.current / 1000;
        const raceAnnounced = lapRaceRef.current;
        if (raceAnnounced !== undefined) {
          events.push(...lapRaceSaid(raceAnnounced, sayAt));
        }
        // #2712, ADR 0072 D-4: the AI pacer's line, screened twice, said only
        // with announcements on (`announce.ts` rank 5i).
        if (pacerArrived !== undefined) events.push({ kind: 'pacer-say', text: pacerArrived });
        // #3305, ADR 0101 D-5.5: the group ride's cue, to the HUD line for its
        // shown time and to the announcer once, on the frame it was selected
        // (`announce.ts` rank 5d′): behind a higher sentence it is dropped, not
        // queued, and stays on the line. The pull's countdown is never offered.
        // #3425: the line is the first-ride walkthrough's while it is the newer.
        const groupCued = groupRideRef.current;
        const groupLine = groupCued === undefined ? undefined : groupRideLineOf(groupCued);
        const groupCueNow =
          groupCued === undefined
            ? undefined
            : groupRideCueShowing(
                groupLine,
                groupCued.state.atMs / 1_000,
                // #3422: Quiet draws no cue line; the strip carries it.
                groupCued.cues.level,
                // #3493: off the front, the line says so at every level.
                groupCued.role,
              );
        if (groupCueNow !== groupCueRef.current) {
          groupCueRef.current = groupCueNow;
          setGroupCue(groupCueNow);
        }
        // #3631: the pull length the rider chose, read back through the same
        // region at the cue's rank, offered once for each change. The announcer
        // holds one event of a rank for its window and the newest takes its
        // place (`announce.ts` §`pending`), so several presses in one window
        // are one sentence, the length they ended on. Offered before the cue: a
        // cue selected on the same frame, or after, is the one that is said.
        // The length a ride starts with is not news.
        const groupPull = groupCued?.riderPullSeconds;
        if (
          groupPull !== undefined &&
          groupPullSaidRef.current !== undefined &&
          groupPull !== groupPullSaidRef.current
        ) {
          events.push(groupRidePullLengthEvent(groupPull));
        }
        groupPullSaidRef.current = groupPull;
        const groupCueOffer = groupRideCueEvent(groupLine, groupCueOfferedRef.current);
        groupCueOfferedRef.current = groupCueOffer.offered;
        if (groupCueOffer.event !== undefined) events.push(groupCueOffer.event);
        // #3306, ADR 0101 D-5.5: and its sound, once, on the same frame: never
        // held or dropped by the announcer's window, which only the sentence
        // waits for (the rule the interval sound follows). `RideCues` is silent
        // for a rider with sounds off or muted; no power reading selects no cue.
        // #3486: a walkthrough line plays its step's (`GROUP_RIDE_WALKTHROUGH_SOUND`).
        const groupCueSound =
          groupCueOffer.event === undefined || groupCueOffer.offered === undefined
            ? undefined
            : groupRideLineSound(groupCueOffer.offered);
        if (groupCueSound !== undefined) cuesRef.current?.cue(groupCueSound);

        // #2546: no power on its cadence while the rider is held on a race's
        // line, in a room's lobby or a countdown, as on `main` where this clock
        // stood still there: a reading would also close the window "Go." needs.
        const preference = heldOnTheLine(race)
          ? { ...announcementsRef.current, powerEverySeconds: 'never' as const }
          : announcementsRef.current;
        const heard = announce(announcerRef.current, {
          now: sayAt,
          readings,
          ...(remaining === undefined ? {} : { remaining }),
          events,
          preference,
        });
        announcerRef.current = heard.state;
        if (heard.sentence !== undefined) {
          setAnnouncement(heard.sentence);
        }
        if (heard.kind === 'screen-off-risk') {
          mayStopSaidRef.current = true;
        }
        if (heard.kind === 'not-recording') {
          notRecordedOwedRef.current = undefined;
        }
        if (heard.kind === 'lap-ended') {
          lapOwedRef.current = undefined;
        }
        if (heard.kind === 'ride-notice') {
          rideNoticeOwedRef.current = undefined;
        }
        deliveryOwedRef.current = deliverySpoken(deliveryOwedRef.current, heard.kind);
        junctionSaidRef.current = junctionSpoken(junctionSaidRef.current, heard.kind);
        if (raceAnnounced !== undefined) {
          lapRaceRef.current = lapRaceHeard(raceAnnounced, heard.kind, sayAt);
        }
        if (heard.sentence === REPLANS_OFF_SAID) {
          replansOffOwedRef.current = false;
        }
        // #400: the distance sound plays on the frame its SENTENCE is said and
        // on no other, so it is never the only carrier of a mark passed.
        if (heard.kind === 'distance-tick') {
          cuesRef.current?.cue('distance');
        }
      }

      const origin = corridorOrigin(road.profile);
      // #2839: the pacer's body, seeded by the route so the same route draws
      // the same pacer on every ride. @see pacerBodyFor
      // #4937: a capture's by its scene: its route is imported afresh for each
      // render, under an id of chance, and the pacer was then a man or a woman by it.
      const botBody = pacerBodyFor(captureScene?.id ?? chosen.id);
      // ⚠️ **Where to DRAW them, which is not where the newest step left them**
      // — #323. The simulation ticks twenty times a second and this loop runs
      // sixty, so reading the state's own distances here drew each position
      // three times and then jumped: the world stepped rather than moved.
      // `drawnAt` blends the last two steps and advances nothing, so calling it
      // once per frame costs a subtraction and cannot move the ride.
      //
      // It is read after `advanceTo` so that the pair it blends is the freshest
      // two steps. ⚠️ **Swapping the two lines is not caught by any test here,
      // and that was measured rather than assumed**: the blend is clamped, so
      // reading it first is still monotonic and still smooth — it simply draws
      // a second whole step further behind, 100 ms instead of 50. That is a
      // latency regression a rider would feel and no assertion in this
      // repository would notice, so it is recorded here rather than claimed to
      // be guarded.
      // ⚠️ **After `advanceTo` and before the draw**, from the state the
      // simulation has just settled on — so the hill the trainer is told about
      // is the hill the rider is on rather than the one they were on last
      // frame. Offered, not awaited: `setSimulationParameters` can take four
      // seconds on a slow machine and must not hold up a frame, and the writer
      // coalesces onto the newest setpoint rather than queueing every one.
      //
      // ⚠️ `state.elapsed`, not `at`. The driver's rate limit and its
      // not-after-the-last-write guard are both *subtractions* of instants, and
      // `elapsed` is derived from the simulation's origin, so it is exactly
      // monotonic and in seconds — `GradientSession.sample` is where that
      // reasoning lives, because the conversion is there.
      //
      // #782: while the rider is being corrected toward a room, the grade may
      // change by at most `net/correction.ts`
      // §`CORRECTION_GRADE_STEP_PERCENT_PER_SECOND` a second.
      // #2899, ADR 0087 D-7: and so it does where an open-world road's
      // heights are not known. The road reads 0 % there, and the grade sent
      // walks to it and back at the same bounded rate.
      const heightsUnknown =
        road.follower?.realHeights === true &&
        !road.follower.heightsKnownAt(simulation.state.ride.distance);
      // #4362: no grade reaches the trainer before a ride held for its world
      // has started — the safety half of "do not start the ride".
      if (!held) {
        const rideSecond = simulation.state.elapsed + heldOnLineMsRef.current / 1000;
        gradientClockRef.current = { at: rideSecond, ms: at };
        gradientRef.current?.sample(
          // 2026-12-15: every write is walked from the last at a rate per
          // second, and a race's rider held on the line is on no simulation
          // clock (`simulation.ts` §`holdAt`). On the announcer's clock
          // instead — the two together, @see heldOnLineMsRef — the walk onto
          // the line's grade goes on through the countdown, as it does for a
          // rider standing still on an ordinary ride, and a race still sends
          // the trainer an ordinary ride's writes.
          seconds(rideSecond),
          simulation.state.ride.distance,
          simulation.correcting || heightsUnknown,
        );
      }
      // On any change, whatever the road: a ride on a road with no height
      // source after one that ended on unknown ground must not keep its notice.
      if (heightsUnknown !== heightsUnknownRef.current) {
        heightsUnknownRef.current = heightsUnknown;
        setHeightsUnknown(heightsUnknown);
      }

      // #1816: the Delivery round, stepped on exactly the simulation steps
      // that ran on this frame (`delivery/ride-round.ts` §"The steps that
      // ran") — none while the simulation owed none, and none while paused,
      // when this loop does not run. It READS the ride and writes nothing the
      // trainer is sent (DL5): the gradient above samples the simulation alone, and
      // is sampled BEFORE this, so a fault in the round cannot stop the loop
      // short of this frame's grade write — and since #3404 it does not stop
      // the loop at all: `tick` ends the round and rides on.
      // #3153: a capture's scripted presses, through the HUD's own ports, so
      // each is taken as a rider's press is.
      const cues = captureCuesRef.current;
      const cue = cues?.due(simulation.state.elapsed);
      if (cues !== undefined && cue !== undefined) {
        const taken = captureCueTaken(
          cue,
          deliveryRef.current,
          lapRaceRef.current,
          simulation.state.ride.speed,
          {
            throwParcel: () => {
              throwPortRef.current.throwParcel('next-house');
              return throwAskedRef.current !== undefined;
            },
            useItem: () => {
              itemPortRef.current.useItem();
            },
            // #3154: a free ride's turn, at the rider's distance, as the HUD presses it.
            // One turn a junction: the next waits for the junction after it.
            turn: (press) => {
              const choice = junctionRef.current;
              const prompt = choice?.prompt(simulation.state.ride.distance);
              if (
                choice === undefined ||
                prompt === undefined ||
                prompt.locked ||
                prompt.distance === captureTurnedAtRef.current
              ) {
                return undefined;
              }
              captureTurnedAtRef.current = prompt.distance;
              const offered = [...pressesOfWays(prompt).values()].some((presses) =>
                presses.includes(press),
              );
              if (offered) choice.press(press, simulation.state.ride.distance);
              return offered;
            },
          },
        );
        if (taken !== undefined) {
          cues.taken(simulation.state.elapsed);
          captureLogRef.current?.note({ kind: 'cue', cue: cue.kind, second: cue.second, taken });
        }
      }
      // #4084's review: and not on a frame that stands the rider, so a crash
      // stands with them under an auto-pause, as it does under *Pause*.
      if (!standing) crashClockRef.current += Math.max(0, at - lastFrameAt);
      const crashClock = crashClockRef.current;
      const delivery = deliveryRef.current;
      if (delivery !== undefined && stepsRun > 0) {
        // The rider's steering is stepped in it, and its offset is where the
        // obstacles meet them and where the frame below draws them (#1853).
        const stepped = stepDeliveryRide(delivery, {
          ticks: stepsRun,
          along: simulation.state.ride.distance,
          speed: simulation.state.ride.speed,
          throwTo: throwAskedRef.current,
          // #3076: the stop is spent on the clock the crash is drawn on.
          clockMs: crashClock,
        });
        throwAskedRef.current = undefined;
        deliveryRef.current = stepped.ride;
        // #3012: the round's game sounds, each beside what the screen and the
        // words already say of it. Sound only: nothing here reaches the trainer.
        for (const name of deliverySounds(delivery, stepped)) effectsRef.current?.play(name);
        if (stepped.ride.score !== delivery.score) {
          captureLogRef.current?.note({ kind: 'score', score: stepped.ride.score });
        }
        let owed = oweRoundChange(deliveryOwedRef.current, delivery.round, stepped.ride.round);
        for (let crash = 0; crash < stepped.crashes; crash += 1) owed = oweCrash(owed);
        // #2577: each parcel that came down, said with what it earned. It is
        // heard once, by #3012's `delivery-delivered` or `delivery-missed` on
        // the game bus above, and by nothing on the cue bus (the owner's ruling
        // of 2026-12-09). Its sentence is owed on the same step and the Score
        // field shows it, so the sound is never the only carrier (`audio-cues.ts`).
        for (const landed of stepped.landed) owed = oweLanded(owed, landed);
        // #2454: and drawn — the rider goes down where they are and gets back
        // up. A drawing only: nothing here is read by the simulation above.
        if (stepped.crashes > 0) {
          crashRef.current = crashFrom(
            crashRef.current,
            crashClock,
            crashSideFor(stepped.ride.steer.offset),
            reducedMotionRef.current,
          );
        }
        // #2362, ADR 0065 D-10.9: on a level, a standing obstacle ahead in words.
        if (stepped.ride.onLevel) {
          owed = oweObstacleAhead(owed, stepped.ride.obstacles, stepped.ride.along);
          // #2365, ADR 0065 D-10.5: a house ahead that must not get a parcel, in words.
          owed = oweSkipHouse(owed, stepped.ride.noDeliveryTargets, stepped.ride.along);
        }
        const ended = stepped.ride.outcome;
        if (ended !== undefined && delivery.outcome === undefined) {
          owed = oweRoundOver(owed, ended, stepped.ride.score);
          // Kept the moment the round ends, so a ride that goes on afterwards
          // and is then lost keeps it too (#1806).
          keepDeliveryWeek(keptStorage(), ended, stepped.ride);
          // #2363, ADR 0065 D-9: a level's round, reached its end, opens the next level.
          // #4008: but not a simulated rider's — a preview rides at a power
          // typed into a box, up to 8× — and a capture writes only to its
          // own store in memory (`keptStorage`), so it keeps its own.
          if (simulated === undefined || captureScene !== undefined) {
            keepLevelFinished(keptStorage(), stepped.ride);
          }
        }
        deliveryOwedRef.current = owed;
      }
      // #2454: how far into a crash the rider is, while one is — on every frame,
      // drawn or not, as the HUD's "Crashed" reads it.
      const crashed = crashRef.current;
      const crashSeconds = crashed === undefined ? 0 : (crashClock - crashed.atMs) / 1000;
      const crashAt =
        crashed === undefined || deliveryRef.current === undefined
          ? undefined
          : crashShare(crashSeconds, reducedMotionRef.current);
      if (crashAt === undefined) crashRef.current = undefined;
      crashShownRef.current = crashAt;
      // #1906: the lap race, stepped on exactly the simulation steps that ran,
      // as the round above: AFTER the grade is sampled, from the simulation's
      // odometer, which is the rider's effort distance (ADR 0060 D-3.1). It
      // writes to itself, the HUD and the frame, never to the trainer (D-2).
      const lapRace = lapRaceRef.current;
      if (lapRace !== undefined && stepsRun > 0) {
        const raced = stepLapRaceRide(lapRace, {
          ticks: stepsRun,
          along: simulation.state.ride.distance,
          // #2463, ADR 0067 D-0: the bots read the rider's power. Read only by
          // the race; the trainer's write above has already been offered.
          ...(sensors.rider.live ? { riderWatts: sensors.rider.power } : {}),
        });
        // #2710: between frames, a race with AI bots asks the instance about
        // the race as it stands, and logs the reply at the race time it comes
        // back. Nothing here waits for it (ADR 0071 D-4.5).
        const asking = askLapRaceRide(raced, sensors.rider.live ? sensors.rider.power : undefined);
        lapRaceRef.current = asking.ride;
        const send = asking.send;
        if (send !== undefined) {
          void tacticsRef.current?.decideTactics(send.input).then((reply) => {
            const now = lapRaceRef.current;
            if (now === undefined) return;
            const answered = answerLapRaceRide(now, send.ask, reply);
            lapRaceRef.current = answered;
            // #4004: a refusal that holds for the rest of the race (the month's
            // AI minutes used on the hosted instance) is said, as a refused start is.
            if (now.model?.unavailable === undefined && answered.model?.unavailable !== undefined) {
              const line = lapRaceModelNote(answered);
              if (line !== undefined) {
                setAiBotsNotice({ text: line, from: simulationRef.current?.state.elapsed ?? 0 });
              }
            }
          });
        }
        // #2461, ADR 0067 D-3.3: the rider's draft from the field, ridden from
        // the next step on as a room's `k` is (`room-ride.ts` §`roomFrame`):
        // a multiplier on the rider's drag in the simulation and nothing
        // else, so the trainer feels it only as the rider arriving sooner.
        // After the grade above was sampled, so this frame's write never
        // sees it. `1` with the switch off: the ride before #2461.
        simulation.draftWith(raced.riderDraft);
      }
      // #3303, ADR 0101: the group, stepped on exactly the simulation steps
      // that ran, as the race above: AFTER the grade is sampled, from the
      // simulation's own odometer and speed, which it reads and never writes
      // (D-4.5). The rider has stopped, for the line, while the power reading
      // is not live (D-4.4, D-6.11). And while the recording under the ride is
      // paused, by the rider or by the recorder's auto-pause, the whole group
      // stands still (#3621, the owner's ruling of 2026-12-01): its clock, its
      // bots and its cues, until the ride resumes. The simulation ran no step
      // on such a frame (`groupPaused`, above), and the session is still told
      // of it, once a frame, so that it is drawn held.
      // #3424: a change of the group's target the rider pressed, taken on the
      // first frame its plan is known, before this frame's steps ride it. It
      // is solved in the planner's worker, never here; a press toward the
      // road's reach that was refused asks its edge, which is asked for here.
      const retargeting = groupRideRef.current;
      if (retargeting?.retarget !== undefined) {
        const planner = groupRetargetPlanner();
        const taken = takeGroupRetarget(retargeting, (want) =>
          planner.peek(want.course, want.targetSpeed, want),
        );
        groupRideRef.current = taken;
        const still = groupRetargetWant(taken);
        if (still !== undefined && taken.retarget !== retargeting.retarget) planner.want([still]);
      }
      const grouped = groupRideRef.current;
      if (grouped !== undefined && (stepsRun > 0 || groupPaused)) {
        const ridden = stepGroupRideSession(grouped, {
          ticks: stepsRun,
          rider: {
            distanceM: simulation.state.ride.distance,
            speedMps: simulation.state.ride.speed,
          },
          riderStopped: !sensors.rider.live,
          paused: groupPaused,
          // #3305: what the cue selector reads. No live reading, no cue (D-6.11).
          powerWatts: sensors.rider.live ? sensors.rider.power : null,
          thresholdWatts: ownThresholdsRef.current.power ?? null,
        });
        // Tied to the recording's timeline from the first frame one is read.
        const timed = groupRideTimed(ridden, trainerPortRef.current?.rideElapsedSeconds?.());
        // The review of PR #3364: the group ride ends at the finish of a
        // route with one, as the plan does. *Keep riding* rides on alone.
        const finished = groupRideFinished(timed);
        groupRideRef.current = finished ? undefined : timed;
        // #3425: the first-ride walkthrough ridden to its end is seen on this device.
        if (grouped.walkthrough?.ended === undefined && timed.walkthrough?.ended === 'completed') {
          seeGroupWalkthroughRef.current();
        }
        // #3486: and it hands the ride to the speed chosen in the setup, a
        // change of the target the planner solves off this thread, as a press's.
        const handedOn = finished ? undefined : groupRetargetWant(timed);
        if (handedOn !== undefined && timed.retarget !== grouped.retarget) {
          groupRetargetPlanner().want([handedOn]);
        }
        // D-3.2: the rider's draft from the line, ridden from the next step
        // on as a race's is: a multiplier on the rider's drag in the
        // simulation and nothing else. After the grade above was sampled, so
        // this frame's write never sees it. `1` once the group ride ended,
        // and #2967: `1` for a rider who chose no draft in *Your ride*, whose
        // HUD reads *Off*: the line still rides, and shelters nobody.
        simulation.draftWith(finished || draftDeclinedRef.current ? 1 : timed.riderDraft);
        // What the ride keeps of its group, to the recording under it: every
        // frame, so a recording begun part-way through the ride has it too,
        // the frame it ended at the finish included.
        const fact = groupRideFact(timed);
        if (fact !== undefined) trainerPortRef.current?.groupRideStepped?.(fact);
      }
      // #1911: a room's lap race, on the same steps and after the same grade:
      // the rider's inputs sent, what the room's newest frame covers dropped,
      // and the drawn offset eased toward the room's. It reads the room and
      // the rider's presses, and writes nothing the trainer is sent.
      const roomRace = roomLapRaceRef.current;
      if (roomRace !== undefined && room !== undefined) {
        roomLapRaceRef.current = stepRoomLapRace(roomRace, {
          ticks: stepsRun,
          nowLocalMs: at,
          race: room.lapRace(),
          sendLane: (lane) => room.changeLane(lane),
          sendUse: () => room.useItem(),
        });
      }

      // #323's interpolation, on the frames that are drawn: `drawnAt` blends the
      // last two simulation steps at THIS instant, so a frame drawn at 20 fps
      // is placed exactly where one drawn at 60 would have been at that moment.
      const drawn = paced.draw ? simulation.drawnAt(at) : undefined;
      // #547: the world is drawn only into a view that has been PREPARED with
      // the ride's first frame — its programs, uploads and first draw paid
      // where nobody sees them — and the first frame this loop builds for a
      // new view is the one it is prepared with. The HUD, the simulation and
      // the trainer run meanwhile, exactly as they do while `three` is still
      // arriving. `prepare` never rejects. @see preparedViewRef
      const view = viewRef.current;
      const prepared = view !== undefined && view === preparedViewRef.current;
      const waiting = !prepared && view !== undefined && view === preparingViewRef.current;
      // #2524: a prepared view with no drawing context is handed no more
      // frames. It would draw none of them — `three-renderer.ts` §`render`
      // returns at once without a renderer, and `hasContext` is fixed when the
      // view is built (`port.ts` §`hasContext`) — so the frame below, most of a
      // frame's work and none of it the trainer's, was built for nobody.
      // Everything above it still runs: the simulation, the grade, the round
      // and the race. The block's other writes are its two dampers, which only
      // this view's frames read, and the name tags, which it lays empty for a
      // view with no context: one view draws a whole ride (`teardown` destroys
      // it, and the next ride's stage mounts a new layer), so the layer under a
      // view with no context has never held a tag. The view is still prepared
      // with one frame, below, so `preparedViewRef` moves exactly as before.
      const blind = prepared && !view.hasContext;
      if (drawn !== undefined && view !== undefined && !waiting && !blind) {
        // #1906: a lap race draws the rider at their race position, effort
        // distance plus race offset (ADR 0060 D-3.3), and its bots beside
        // them. The drawing only: the grade above was read at the odometer.
        // #3303: a group ride draws its bots through the same pack layout,
        // and the rider where the ride has them. One mode a ride.
        const racing = lapRaceRef.current;
        const grouping = groupRideRef.current;
        const raceDrawn =
          racing !== undefined
            ? lapRaceDrawing(
                racing,
                drawn.riderDistance,
                SIMULATION_STEP_SECONDS - simulation.pendingSecondsAt(at),
                reducedMotionRef.current,
              )
            : grouping !== undefined
              ? groupRideDrawing(
                  grouping,
                  drawn.riderDistance,
                  SIMULATION_STEP_SECONDS - simulation.pendingSecondsAt(at),
                )
              : undefined;
        // #1911: a room's lap race draws the rider at their effort distance
        // plus the offset the room gave them (eased), and every other rider at
        // theirs. The drawing only: the grade above was read at the odometer.
        const roomRacing = roomLapRaceRef.current;
        const roomLapNow = roomRacing === undefined ? undefined : room?.lapRace();
        const roomRaceDrawn =
          roomRacing === undefined
            ? undefined
            : roomLapRaceDrawing(roomRacing, roomLapNow, drawn.riderDistance);
        // #3021, ADR 0094 D-6.1: a round's rider is drawn, and the camera
        // follows them, at the ride distance plus the round's crash offset —
        // held by a crash and paid out after, blended between the same two
        // steps as `drawnAt`. The drawing only: the grade above was read at the
        // odometer, and nothing that feeds the simulation reads this.
        const roundDrawnDistance =
          deliveryRef.current === undefined
            ? drawn.riderDistance
            : drawnRiderDistance(
                deliveryRef.current,
                drawn.riderDistance,
                simulation.pendingSecondsAt(at) / SIMULATION_STEP_SECONDS,
              );
        // #1853: where the round has steered the rider, the place the
        // obstacles meet them; none on a ride with no round, or in a room (DL9).
        const deliverySteered = steeredLateralFor(deliveryRef.current?.steer, {
          inRoom: roomRef.current !== undefined,
        });
        // #4554, ADR 0114: the round's oncoming cars where the rider is drawn,
        // and the rider drawn clear of them. A drawing: the round keeps the
        // lane it steered to, and reads neither.
        const roundTraffic =
          deliverySteered === undefined ||
          ghostRef.current !== undefined ||
          !roundCarsDrawnRef.current
            ? undefined
            : roundTrafficRef.current?.oncomingAt(roundDrawnDistance);
        const roundLateral =
          deliverySteered === undefined || roundTraffic === undefined
            ? deliverySteered
            : clearOfTraffic(roundTraffic, roundDrawnDistance, deliverySteered);
        // #2456: the sideways speed the steering is moving the rider at, which
        // the drawn sway follows; nought on a ride nobody steers.
        const steeringSpeed =
          raceDrawn?.steeringSpeed ??
          roomRaceDrawn?.steeringSpeed ??
          (deliverySteered === undefined || deliveryRef.current === undefined
            ? 0
            : // #4554: and the ease clear of a car, turned into as a lane change
              // is, less what of a lane change the ease holds back.
              trafficSway(
                roundTraffic ?? [],
                roundDrawnDistance,
                deliverySteered,
                sidewaysSpeedOf(deliveryRef.current.steer),
                simulation.state.ride.speed,
              ));
        const swaySeconds = steeredSwayAt === undefined ? 0 : (at - steeredSwayAt) / 1000;
        const swayBefore = steeredSway;
        steeredSway = dampedSway(steeredSway, steeringSpeed, swaySeconds);
        steeredSwayAt = at;
        // #2494: how fast the sway moved over the frame, which turns the bars.
        const steeredSwayRate = swaySeconds > 0 ? (steeredSway - swayBefore) / swaySeconds : 0;
        const scenery = rideSceneryRef.current;
        const streetNames = scenery?.streetNames ?? [];
        const unturned = sceneFrame({
          // #2982: the view followed this frame, and every distance on it read at
          // the view's own: an open-world ride's odometer less its origin.
          profile: road.profile,
          origin,
          // #679: the board before a line reads in the rider's own units.
          units: unitsRef.current,
          state: onRoad,
          riderDistance: alongView(
            road,
            raceDrawn?.riderDistance ?? roomRaceDrawn?.riderDistance ?? roundDrawnDistance,
          ),
          // #2989: an open-world ride's path, a new view's line eased in from
          // the one drawn before it, so a junction choice moves neither the
          // drawn rider nor the camera (ADR 0089 C-6). Every other ride's is
          // its route's own line, which the scene builds.
          drawnPath: road.follower?.drawnPath(drawn.riderDistance),
          // #4944: and how far the ride had gone where that view starts, so
          // the wheels do not jump where it is laid again.
          profileStartsAt: road.origin,
          // #237: the bot's odometer, from the state the simulation just
          // advanced. `SceneInput.botDistance` was declared and optional and
          // never supplied, which is why a built, tested and green pacer drew
          // nothing on a real 47.53 km route.
          ...(drawn.botDistance === undefined
            ? {}
            : { botDistance: alongView(road, drawn.botDistance) }),
          ghost: ghostRef.current,
          // #2839: the rider's own body, on their marker and their ghost's.
          riderBody: riderBodyRef.current,
          botBody,
          // #4937: a film shot that looks back needs the road behind the rider.
          behindMetres: captureFilmRef.current?.behindMetres,
          // #245: the rung's scenery budget, so a throttling phone stops
          // *placing* the scenery it is about to stop drawing. @see
          // scatterItemsRef for why this is not read off `quality` here.
          scatterItems: scatterItemsRef.current,
          // #460, the same shape for the same reason. @see structureItemsRef
          structureItems: structureItemsRef.current,
          // #1541: the people the rung draws — none but on the realistic top rung.
          people: peopleRef.current,
          // #4642: the tufts, flowers, leaves and stones beside the road, on a
          // rung that draws them. Scenery only.
          groundCover: groundCoverRef.current,
          // #2969: and on both verges of a built-in level's round, which maps
          // no footway and builds no village street.
          vergeWalkers: deliveryRef.current?.onLevel === true,
          // #2722: other cyclists on the road, on a free ride or a workout,
          // and since #4363 beside the pacer and in a group ride (where
          // `scene.ts` draws only the oncoming ones) — never in a room, a lap
          // race, a Delivery round, or beside a ghost — and, through
          // `people`, only where the rung draws people. Scenery only: no
          // simulation or trainer reads them.
          sceneryCyclists:
            roomRef.current === undefined &&
            racing === undefined &&
            roomRacing === undefined &&
            deliveryRef.current === undefined &&
            ghostRef.current === undefined,
          // #3278: parked cars on the mapped driveways, aprons and side
          // streets, on every ride but a Delivery round, whose parked cars are
          // its own obstacles. Scenery only: no simulation or trainer reads one.
          parkedCars: deliveryRef.current === undefined,
          // #3283: cars driving on the road, on a free ride or a workout,
          // and since #4363 beside the pacer and in a group ride, as the
          // cyclists above, and since #4554 in a Delivery round (ADR 0114) —
          // never in a room, a lap race, or beside a ghost. Scenery only: no
          // simulation, event or trainer reads one.
          movingCars:
            roomRef.current === undefined &&
            racing === undefined &&
            roomRacing === undefined &&
            ghostRef.current === undefined,
          // #4554: and a round's are the ones it did not rule out. Nothing
          // else a steered rider's frame may carry.
          roundTraffic,
          // #4363: a group ride's frame, the one ride that draws bots and
          // steers the rider that the two above may put anything on the road for.
          groupRide: racing === undefined && grouping !== undefined,
          // #4363: and this ride's own memory of its cars, the same every frame.
          movingCarMemory: (movingCarMemoryRef.current ??= movingCarMemory()),
          // #4374: and whether a member may soon pull off into the cars' lane, so
          // none that would meet them there comes into view. Optional the
          // unsafe way round (`scene.ts`), so `group-ride-wiring.test.tsx`
          // reads it back off every frame's input.
          pullOffWithin:
            racing === undefined && grouping !== undefined
              ? (seconds) => groupPullOffWithin(grouping, seconds)
              : undefined,
          // #349: how far the cranks have turned. `port.ts`
          // §`RiderMarker.crankAngle` records that an optional field nobody
          // supplies is a hole this repository's gates cannot see, which is
          // exactly what `botDistance` was before #237 — so `GameView.test.tsx`
          // reads this back off the frame the renderer was handed.
          crankAngle: crankRef.current,
          // #625: whether that angle is being turned by a reading — the body
          // rocks exactly while the HUD shows a cadence. @see cadenceTurns
          pedalling: pedallingRef.current,
          // #1999: the cadence the rider's position on the bicycle is chosen
          // from, beside their power, grade and speed. @see turningCadence
          cadence: cadenceRef.current,
          // #783: the room's drawn riders — where they are, and nothing else.
          // #1911: in a lap race, each at their effort distance plus the
          // room's race offset for them.
          ...(roomNow === undefined
            ? {}
            : {
                remoteRiders:
                  roomRaceDrawn === undefined
                    ? roomNow.remoteRiders
                    : roomNow.remoteRiders.map((rider) => ({
                        ...rider,
                        distanceMetres:
                          rider.distanceMetres + roomRaceDrawn.offsetOf(rider.riderId),
                      })),
              }),
          // #1539: the corridor this ride was given, or none.
          ...(scenery === undefined
            ? {}
            : {
                worldCorridor: scenery.corridor,
                landClass: scenery.land,
                mappedBuildings: scenery.buildings,
              }),
          // #4645: and the route's own planting, in the realistic world alone.
          composition: compositionRef.current,
          // #4641: the route's stored light, for the renderer to read as it goes.
          storedShade: storedShadeRef.current,
          // #3245: a saved route's street names, on every frame of a ride that
          // names one (#3107: so the belt is made ready on its first frame).
          // #4408: and an empty list on every frame of a ride that may yet get
          // its map, for the same reason: `three-renderer.ts` §`#stage` then
          // links the mapped buildings' programs behind the loading screen.
          ...(streetNames.length === 0 && lateReadRef.current === undefined ? {} : { streetNames }),
          // #2902: an open-world ride's mapped buildings, planned round the
          // rider from its tiles as it goes (`open-world/tile-buildings.ts`),
          // and ranked by the ways on from the next junction too.
          ...(road.follower === undefined
            ? {}
            : {
                mappedBuildings: road.follower.buildings(),
                // #2903: and its streets, drawn to the fog as road, with a
                // stub at each junction (`open-world/street-corridor.ts`).
                worldCorridor: road.follower.streets(),
                // #3107: read a slice a frame, and handed on as last read
                // until a reading is whole, so no view or block change
                // reads every street inside one frame.
                streetScans: road.follower.streetScans,
                // #3105: and its tiles' real water, as the land mask the scene
                // draws the rivers, lakes and coast from and bridges the road
                // over (`open-world/water-mask.ts`); none away from water.
                landClass: road.follower.water(),
                // #3052: and where each named street's name is painted on it.
                streetNames: road.follower.streetNames(),
                // #3131: and the mapped town round the rider, how built-up each
                // street is with it, so a city street is dressed as one.
                ...openWorldTownOf(road.follower),
                mappedBranches: road.follower.branchesAhead(simulation.state.ride.distance),
                // #3051: and the ways out the route does not take, so the
                // scenery stands along each before a choice and after it.
                waysOut: road.follower.waysOut(simulation.state.ride.distance),
                // #3123: and each junction where the route turns off the road
                // it came along, so that road is drawn on past it once passed.
                turnedOff: road.follower.turnedOff(simulation.state.ride.distance),
                // #3133: and each junction the route turns through, drawn as
                // the streets meeting there rather than as one road bending.
                junctionsTurned: road.follower.junctionsTurned(simulation.state.ride.distance),
                // #3095: and every junction it has seen, where a village's
                // street is cut so the piece past one is laid alike on each way.
                junctionsSeen: road.follower.junctionsSeen(),
              }),
          ...(scenery === undefined ? {} : { mappedTown: scenery.town }),
          // #1853: where the round has steered the rider, the place the
          // obstacles meet them; none on a ride with no round, or in a room
          // (DL9). Optional the unsafe way round (`scene.ts`), so
          // `delivery-wiring.test.tsx` reads it back off every frame's input.
          steeredLateral:
            raceDrawn?.steeredLateral ?? roomRaceDrawn?.steeredLateral ?? roundLateral,
          // #2456: and how fast it is drawn moving there, which turns and leans
          // the bicycle into a lane change. Optional the unsafe way round too,
          // so the wiring tests read it back off the frames of a lane change.
          steeredSway,
          // #2494: and how fast that is changing, which turns the bars into
          // the move and out of it. Optional the unsafe way round too.
          steeredSwayRate,
          // #2396: and the camera's eye moved off any parked car, and since
          // #4554 any moving one, it is alongside, so it never passes through
          // one. A drawing only. Optional the unsafe way round (`scene.ts`), so
          // `delivery-wiring.test.tsx` reads it back off every frame's input.
          cameraLateral:
            roundLateral === undefined || deliveryRef.current === undefined
              ? undefined
              : eyeLateralBesideParkedCars(
                  deliveryRef.current.obstacles,
                  roundDrawnDistance,
                  roundLateral,
                  deliveryRef.current.obstacleState,
                  roundTraffic,
                ),
          ...(raceDrawn === undefined
            ? {}
            : {
                raceBots: raceDrawn.raceBots,
                ...(raceDrawn.riderHit === undefined ? {} : { riderHit: raceDrawn.riderHit }),
              }),
          // #2454: the round's crash, drawn as a fall and a getting back up.
          // Optional the unsafe way round (`scene.ts`), so
          // `delivery-wiring.test.tsx` reads the fallen rider back off the frames.
          // #2493: and how long ago, for the realistic rider's crash clip —
          // never under reduced motion, which keeps #2475's still pose.
          ...(crashAt === undefined || crashed === undefined
            ? {}
            : {
                riderCrash: {
                  share: crashAt,
                  side: crashed.side,
                  ...(reducedMotionRef.current ? {} : { seconds: crashSeconds }),
                },
              }),
        });
        // #1994: the camera's heading, damped from the last drawn frame's, by
        // the wall clock between them, so a corridor that jumps turns the view
        // rather than cutting it, at a rate no frame rate changes — and more
        // gently for a rider who asked for reduced motion (§4e).
        // `GameView.test.tsx` reads it back off the frames the renderer was handed.
        cameraHeading = dampedHeading(
          cameraHeading,
          unturned.camera,
          (at - cameraHeadingAt) / 1000,
          reducedMotionRef.current,
        );
        // #3045: the look-ahead by the same clock, and the same rule for a
        // length: coming out of a turnaround it grows over a second rather
        // than in two frames. `GameView.test.tsx` reads it back off the frames.
        cameraLookAhead = dampedLookAhead(
          cameraLookAhead,
          unturned.camera.targetAheadMetres,
          (at - cameraHeadingAt) / 1000,
        );
        // #3371: a group ride's camera stands back and up, so the rider sees
        // the line ahead and the bots coming past; it eases back to the solo
        // camera when the group is gone. By the same clock.
        cameraGroupShare = easedGroupRideShare(
          cameraGroupShare,
          grouping === undefined ? 0 : 1,
          (at - cameraHeadingAt) / 1000,
        );
        cameraHeadingAt = at;
        // #3066: across a pressed U-turn, the camera turns about the drawn
        // rider, who moves smoothly through it, rather than about a point
        // that swung behind them with the road at the press.
        const riderMarker = unturned.markers.find((marker) => marker.kind === 'rider');
        const carried =
          cameraUTurn === undefined || riderMarker === undefined
            ? unturned.camera
            : pivotDuringUTurn(
                unturned.camera,
                riderMarker,
                cameraUTurn.held,
                drawn.riderDistance - cameraUTurn.at,
              );
        if (carried === unturned.camera) cameraUTurn = undefined;
        cameraPivotOff =
          riderMarker === undefined
            ? undefined
            : { x: carried.x - riderMarker.x, z: carried.z - riderMarker.z };
        const scene = {
          ...unturned,
          // #3371: moved back and up last, after the turn, so the heading and
          // the look-ahead are damped about the point they always were.
          camera: groupRidePose(
            turnedPose(carried, cameraHeading, cameraLookAhead),
            cameraGroupShare,
          ),
        };
        // #1814, #1815: the round's parcels, markers and obstacles, on the
        // frame's own corridor. A frame carrying them is held to Delivery's
        // own village ceiling (`realistic-budget.ts` §`villageDrawCallCeiling`,
        // DL6b); every ordinary ride's frame carries none and keeps the 50.
        // Placed at the newest step and the time past it, so a parcel does
        // not move at 20 Hz on a 60 Hz screen. ⚠️ That is up to one step
        // (50 ms) AHEAD of where the rider is drawn, which `drawnAt` blends a
        // step behind the newest state (#323): `in-view.ts` takes no time
        // before a step, and a parcel drawn behind its throw would be worse.
        // Where a parcel lands is the step's either way (`throw.ts`).
        const round = deliveryRef.current;
        // #3281: an ordinary ride's light and weather, which a clear day does
        // not carry at all, so its frame is the one it always was.
        const rideWeather = rideWeatherRef.current;
        const rounded =
          round === undefined
            ? rideWeather === undefined
              ? scene
              : { ...scene, weather: rideWeather }
            : {
                ...scene,
                delivery: deliveryInView({
                  corridor: scene.corridor,
                  targets: round.targets,
                  round: round.round,
                  throws: round.throws,
                  obstacles: round.obstacles,
                  obstacleState: round.obstacleState,
                  noDelivery: round.noDeliveryTargets,
                  // #2366: in rain or at dusk a marker shows once the rider is closer,
                  // and the frame carries the weather for the rain and the light.
                  riderAlong: round.along,
                  // #4556: and where they are drawn, which is what moves a slow car ahead.
                  drawnAlong: roundDrawnDistance,
                  revealMetres: round.revealMetres,
                  weather: round.weather,
                  sinceStep: simulation.pendingSecondsAt(at) / SIMULATION_STEP_SECONDS,
                  // A car's indicator is lit steadily, not flashing, under reduced motion.
                  steadyIndicators: reducedMotionRef.current,
                  // #3077, ADR 0094 D-3.3: while a crash draws the rider down,
                  // where they lie, for an oncoming rider to steer round them.
                  held:
                    crashRef.current === undefined || crashShownRef.current === undefined
                      ? undefined
                      : {
                          along: roundDrawnDistance,
                          lateral: round.steer.offset,
                          fallenTo: crashRef.current.side,
                          seconds: (crashClockRef.current - crashRef.current.atMs) / 1000,
                        },
                  // #2577: where each parcel came down lately, a hit or a miss.
                  landed: round.landed,
                }),
              };
        // #1902, #1906: a lap race's pick-ups and puddles, on the frame's own corridor.
        // #1911: a room's, its pick-up points; the room sends no puddle's place.
        const roomRaceState =
          roomRacing === undefined ? undefined : roomLapRaceState(roomRacing, roomLapNow);
        const frame =
          racing !== undefined
            ? { ...rounded, lapRace: lapRaceFrame(racing, scene.corridor) }
            : roomRaceState !== undefined && roomRaceState.itemsOn
              ? {
                  ...rounded,
                  lapRace: lapRaceInView({
                    corridor: scene.corridor,
                    race: roomRaceState,
                    startAlong: 0,
                  }),
                }
              : rounded;
        if (prepared) {
          // #4937: a film shot is drawn by its own camera, and says why it may not be.
          const filmed = captureFilmRef.current?.frame(
            frame,
            alongView(road, drawn.riderDistance),
            at,
            worldAspect(worldSizeRef.current),
          );
          view.render(
            filmed === undefined
              ? frame
              : {
                  ...frame,
                  camera: filmed.camera,
                  markers: filmed.markers,
                  film: { lens: filmed.lens, rider: frame.camera, exposure: captureExposure() },
                },
          );
          // #3152: told to the capture tool, which steps the next frame only
          // once this one has drawn the world.
          // #3153: counted in the ride's log, which stamps its events by it.
          const captureLog = captureLogRef.current;
          if (captureRecordingRef.current !== undefined && captureLog !== undefined) {
            captureLog.drew();
            publishCaptureFrame({
              drawn: captureLog.drawn,
              distance: simulation.state.ride.distance,
              elapsed: simulation.state.elapsed,
              // #3175: the world the view drew, as it says itself.
              world: view.drawnWorld ?? 'stylised',
              events: captureLog.events(),
              rider: { body: riderBodyRef.current, kit: kitColourRef.current },
              ...(filmed === undefined
                ? {}
                : {
                    film: {
                      fault: filmed.fault,
                      cut: view.filmCut,
                      measures: filmed.measures,
                      speed: simulation.state.ride.speed,
                    },
                  }),
            });
            if (filmed !== undefined) publishNegative(() => view.negative?.());
          }
          // #783: the other riders' names over the frame just drawn — DOM,
          // so no draw call and no triangle in either world. Only a room ride
          // carries one, and only with a world to lay them over; any other
          // frame reads nothing off the page.
          const names = namesRef.current;
          const world = canvasRef.current;
          if (
            names !== null &&
            world !== null &&
            (names.childElementCount > 0 ||
              frame.markers.some((marker) => marker.label !== undefined))
          ) {
            layNameTags(
              names,
              world,
              view.hasContext
                ? nameTags(
                    frame,
                    { width: world.clientWidth, height: world.clientHeight },
                    view.drawnWorld,
                  )
                : [],
            );
          }
          // #2755: a marker at the world's edge for the pacer or the ghost
          // while it is not drawn in view — DOM again, no draw call. Only a
          // ride with one to chase, and only with a world to lay it over.
          const edges = offScreenRef.current;
          const chases =
            view.hasContext &&
            (simulation.state.bot !== undefined || ghostRef.current !== undefined)
              ? chasedGaps(simulation.state, ghostRef.current, outcomeRef.current)
              : [];
          if (
            edges !== null &&
            world !== null &&
            (edges.childElementCount > 0 || chases.length > 0)
          ) {
            // The observer's size; a layout read only where there is no observer.
            const { width, height } = worldSizeRef.current ?? {
              width: world.clientWidth,
              height: world.clientHeight,
            };
            const hud = (): readonly PageBox[] => {
              const kept = hudBoxesRef.current;
              if (
                kept !== undefined &&
                kept.width === width &&
                kept.height === height &&
                at - kept.at < HUD_BOXES_MS
              ) {
                return kept.boxes;
              }
              const covers = edges.parentElement?.querySelectorAll(HUD_PANELS_SELECTOR) ?? [];
              const boxes = boxesOver(world, covers);
              hudBoxesRef.current = { at, width, height, boxes };
              return boxes;
            };
            layOffScreenMarkers(
              edges,
              world,
              offScreenMarkers(frame, { width, height }, chases, hud),
            );
          }
        } else {
          preparingViewRef.current = view;
          // The arrival's own bump (above) carries the guarantee that a warm-up it
          // overtook readies nothing; this one is defence in depth.
          prepareRoundRef.current += 1;
          const round = prepareRoundRef.current;
          const settled = (): void => {
            // #2663: a warm-up the world's arrival overtook readies nothing.
            if (prepareRoundRef.current === round) preparedViewRef.current = view;
          };
          if (worldHeldRef.current === undefined) {
            void view.prepare(frame).then(settled);
          } else {
            // #4709: a held ride's first frame is staged a task after it was
            // built. Its scene and its staging were one task behind the
            // loading screen, the longest left there (300 ms on a desktop
            // slowed six times); the screen is now painted between the two.
            // The frame's arrays are lent until the next frame is built, and
            // none is while this view is the one being prepared (`waiting`,
            // and the hold in `tick`). If the ride was overtaken meanwhile —
            // the rider chose the simple world, or left — this frame stages
            // nothing: the loop builds another for the new round, or none.
            void nextTask().then(() => {
              if (prepareRoundRef.current !== round || viewRef.current !== view) return;
              return view.prepare(frame).then(settled);
            });
          }
        }
      }

      // The measurement `quality.ts` decides from. Taken here because this is
      // the only place that knows how long a frame took.
      //
      // ⚠️ **Since #476 it is the pacer's sample, not the gap since the last
      // animation frame.** Under a cap that gap is either a skipped frame's
      // idle vsync — a "fast frame" that would climb a hot device back up — or
      // the cap itself, 50 ms at 20 fps, which the ladder would read as heat
      // for ever. `frame-pacer.ts` samples only the gap that follows a DRAWN
      // frame, which on the uncapped top rung is exactly what this was.
      // ⚠️ **Read and closed over BEFORE the updater, and that was the whole
      // of #245's second finding** — there has been no updater since #482,
      // which feeds the ladder synchronously through `qualityRef`.
      // `lastFrameAt` is a `let` in this effect's
      // scope, so an updater that subtracted it *inside* the closure would be
      // captured by reference — and React invokes an updater during the next
      // render, by which time the line below has already moved it to `at`. The
      // ladder was therefore fed `frameMs: 0` on every frame of every ride:
      // always "cool", never hot, so the reduction path #91 asks for could not
      // fire at all. Since #2289 it is the ladder's only input.
      const frameMs = paced.frameMs;
      lastFrameAt = at;
      if (frameMs !== undefined) {
        // #4362: no ride runs while its realistic world arrives any more, so
        // #2289's arrival window (once `REALISTIC_ARRIVAL_LIMIT_MS`) is gone:
        // the loading screen's *Start in the simple world* bounds the wait.
        const previous = qualityRef.current;
        // #2289: frame time alone. The thermal forecast is not read — the
        // owner's ruling; Android throttles a hot device itself.
        // #5006: with how long its picture stood and whether that was late,
        // where the ride is held at 30.
        const sample = { frameMs, stoodMs: paced.stoodMs, late: paced.late };
        // #2513: a Delivery round's houses are mapped buildings, which only the
        // realistic world draws, so while one runs the ladder holds realism's
        // floor rather than leaving it (`quality.ts` §`nextWorldQuality`).
        const running = deliveryRef.current;
        // #3175: a capture is drawn offline on a stepped clock, so its frame
        // times are the step's, not the device's: the ladder is not fed and
        // the ride stays on the rung it started on, the realistic world's top.
        const next =
          captureRecordingRef.current === undefined
            ? nextWorldQuality(
                previous,
                sample,
                running !== undefined && running.outcome === undefined,
              )
            : previous;
        // #2289: why the realistic ladder moved, kept where the owner can read it.
        const report = realisticWatchRef.current?.observe(
          previous,
          next,
          sample,
          simulation.state.elapsed,
        );
        if (report !== undefined) {
          writeRealisticReport(deviceStorage(), report);
        }
        qualityRef.current = next;
        // A render only when the RUNG changes — #482. @see qualityLevel
        if (next.quality.level !== previous.quality.level) {
          setQualityLevel(next.quality.level);
        }
        // #475: out of realism for the rest of the ride, and said.
        if (next.realistic !== previous.realistic) {
          setRealisticRung(next.realistic);
          setWorldNotice({ text: REALISTIC_WORLD_LEFT_NOTICE, from: simulation.state.elapsed });
        }
      }
      return true;
    };
    /**
     * #3404: a frame that threw. The optional modes it was running end and the
     * loop goes on; with none running, the core of the ride failed, so the
     * trainer is let go as *End ride* lets it go, the loop stops and the
     * rider is told. Returns whether the loop goes on. @see ride-fault.ts
     */
    const frameFailed = (error: unknown): boolean => {
      const ended: RideMode[] = [];
      if (groupRideRef.current !== undefined) {
        groupRideRef.current = undefined;
        ended.push('group-ride');
      }
      const racing = lapRaceRef.current;
      if (racing !== undefined) {
        lapRaceRef.current = undefined;
        // #2710's hold on the instance's model, let go as `teardown` lets it go.
        if (racing.model !== undefined) void tacticsRef.current?.endTacticsRace();
        ended.push('lap-race');
      }
      if (deliveryRef.current !== undefined) {
        deliveryRef.current = undefined;
        roundTrafficRef.current = undefined;
        throwAskedRef.current = undefined;
        crashRef.current = undefined;
        crashShownRef.current = undefined;
        ended.push('delivery');
      }
      // ⚠️ The pacer's clean-up writes its log through the trainer port, the
      // call a fault may have come from, so it can throw a second time. A
      // throw here must not escape `tick`: the ride would freeze with the
      // trainer holding its grade. It takes the core answer below instead.
      let cleanedUp = true;
      const directed = modelPacerRef.current;
      if (directed !== undefined) {
        modelPacerRef.current = undefined;
        pacerSayRef.current = undefined;
        pacerDoingRef.current = undefined;
        try {
          directed.director.end();
          ended.push('ai-pacer');
        } catch {
          cleanedUp = false;
        }
        setPacerSay(undefined);
      }
      const simulation = simulationRef.current;
      if (cleanedUp && ended.length > 0) {
        // A race's or a group's shelter ends with it: the rider rides alone.
        if (ended.includes('group-ride') || ended.includes('lap-race')) simulation?.draftWith(1);
        console.error(rideFaultLog(ended, error));
        const text = modeEndedText(ended);
        setModeEnded({ text, from: simulation?.state.elapsed ?? 0 });
        setAnnouncement(text);
        return true;
      }
      // ⚠️ **First**, for `teardown`'s reason: no load left on the rider.
      const gradient = gradientRef.current;
      gradient?.stop();
      loopRunningRef.current = false;
      console.error(rideFaultLog([], error));
      const text = rideStoppedText(gradient !== undefined);
      setRideStopped(text);
      setAnnouncement(text);
      return false;
    };
    /**
     * The loop's one callback, asking for the next frame only at its end.
     * ⚠️ **#3404: it catches.** Before it did, a throw anywhere in a frame
     * escaped, the next frame was never asked for, and the ride froze with the
     * trainer holding the last grade it was sent.
     */
    const tick = (frameAt: number): void => {
      // #4362, stage 2 of `realistic-start.ts`: a realistic ride held until
      // its view is prepared. A frame is built only to ask that `prepare` —
      // again if the world's arrival overtook the ask (#2663) — and the wait
      // is ended once it has settled. `begin` starts the ride.
      const holding = worldHeldRef.current;
      if (holding !== undefined) {
        const view = viewRef.current;
        if (view !== undefined && view === preparedViewRef.current) {
          holding.end({ kind: 'prepared' });
        } else if (view !== undefined && view !== preparingViewRef.current) {
          const frameTimed = loadPart('first-frame');
          try {
            if (!rideFrame(frameAt, true)) return;
          } catch (error: unknown) {
            if (!frameFailed(error)) return;
          } finally {
            frameTimed();
          }
        }
        // The wait is no part of the ride: no countdown, step or frame time counts it.
        lastFrameAt = clock();
        pacer = new FramePacer();
        frame = requestAnimationFrame(tick);
        return;
      }
      try {
        if (!rideFrame(frameAt)) return;
      } catch (error: unknown) {
        if (!frameFailed(error)) return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      loopRunningRef.current = false;
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
    // ⚠️ The quality level is read inside `tick` and is deliberately NOT a
    // dependency. Re-running this effect on every quality change would cancel
    // the frame, destroy the renderer and rebuild it mid-ride — and quality
    // changes exactly when the phone is least able to afford that. It is read
    // through `qualityRef`, which does not go stale (#482; it was `setQuality`'s
    // updater form until then), and the level is applied to the live renderer
    // by the effect below instead.
  }, [phase, chosen, port, props.renderer, props.now, props.frameNow]);

  /** Re-renders a paused ride when what its trainer is told has changed: no frame does. */
  const [, setPausedRoad] = useState<GradientSessionState | undefined>(undefined);
  // #5056: the HUD's *Pause* eases the trainer to a flat road while it holds.
  // The loop above has stopped, so the pause has a clock of its own, and it
  // drives the gradient alone (`gradient.ts` §`easeForPause` says how gently,
  // and that a descent is left as it is). A workout's trainer is not the
  // game's, so there is no session here and its own pause stands (#2667).
  useEffect(() => {
    const gradient = gradientRef.current;
    // The seconds the session is on, carried on by the wall clock. With none,
    // no frame has sampled it, so it has sent nothing and there is nothing to ease.
    const from = gradientClockRef.current;
    if (phase !== 'paused' || gradient === undefined || from === undefined) return;
    const clock = props.now ?? (() => performance.now());
    let shown = gradient.state();
    // The grade the trainer held when a refusal was last said. A refused step is
    // tried again from the grade held, so a refusal at another grade is a new one.
    let heldWhenSaid = shown.asked;
    /** A refusal the rider has still to hear. */
    let owed: string | undefined;
    /** The grade the trainer had confirmed when {@link owed} was: another one is a write landed since. */
    let confirmedWhenOwed = shown.confirmed;
    // The HUD's region is one, and *End ride*'s question has it while it is
    // open (`askToEnd`), so a refusal waits for the answer. The region sets its
    // text in place, so a sentence it already holds is heard again only if it
    // is emptied first, and filled on the next turn.
    const sayOwed = (): void => {
      if (owed === undefined || endAskRef.current !== undefined) return;
      if (announcementRef.current === owed) {
        setAnnouncement('');
        return;
      }
      setAnnouncement(owed);
      owed = undefined;
    };
    const ease = (): void => {
      // Read BEFORE the next write is offered: offering one clears the fault.
      const now = gradient.state();
      // #5083: a write has landed since and nothing is wrong now, so the refusal
      // is no longer true. By the grade CONFIRMED: `fault` and `asked` both move
      // while a write is only on its way, and that one may be refused too.
      if (now.fault === undefined && now.confirmed !== confirmedWhenOwed) owed = undefined;
      sayOwed();
      if (now.asked !== shown.asked || now.fault !== shown.fault) {
        shown = now;
        setPausedRoad(now);
        // The loop's announcer is stopped, so a refusal is said here, once —
        // and once more if a write has landed since.
        if (
          now.fault !== undefined &&
          (now.fault !== gradientFaultRef.current || now.asked !== heldWhenSaid)
        ) {
          gradientFaultRef.current = now.fault;
          heldWhenSaid = now.asked;
          owed = `Trainer: ${now.fault}`;
          confirmedWhenOwed = now.confirmed;
          sayOwed();
        }
      }
      gradient.easeForPause(seconds(from.at + (clock() - from.ms) / 1000));
    };
    ease();
    const timer = setInterval(ease, PAUSE_EASE_TICK_MS);
    return () => {
      clearInterval(timer);
      // Still unheard: the loop says it, on its first frame, if it still stands.
      if (owed !== undefined) gradientFaultRef.current = undefined;
    };
  }, [phase, props.now]);

  useEffect(() => {
    // #426, the latch: a step down takes the shadow map away for the rest of
    // the ride, and climbing back to level 0 does not return it. Only the next
    // ride's start re-reads the device's choice. `quality.ts` §`keepsShadowMap`
    // says why a rung that came back would flap.
    shadowMapRef.current = keepsShadowMap(shadowMapRef.current, qualityLevel);
    const settings = rungOf(
      { realistic: realisticRung, quality: { level: qualityLevel, pressure: 0 } },
      shadowMapRef.current,
      renderScaleCapRef.current,
      edgeSmoothingRef.current,
    );
    // ⚠️ Both halves of the rung, from one place. The renderer stops submitting
    // the instances and `sceneFrame` stops placing them — #245, and
    // `ScatterBelt.setBudget` says why neither alone is the whole of it.
    scatterItemsRef.current = settings.scatterItems;
    structureItemsRef.current = settings.structureItems;
    peopleRef.current = settings.people;
    roundCarsDrawnRef.current = drawsMovingCars(settings);
    groundCoverRef.current = drawsGroundCover(settings);
    // #476: the loop reads this on its next animation frame.
    frameCapRef.current = settings.frameCap;
    viewRef.current?.setQuality(settings);
    // #382. The rung's fifth figure, and the only one that leaves this file —
    // `quality.ts` §`QualitySettings.capture` argues why capture is the first
    // thing a warming phone gives up and why this does NOT stop the camera.
    props.camera?.throttle(settings.capture);
    // #390. The rung's presence figure, from the same place and for the
    // converse reason: the work that is not the world goes before any of it.
    // `quality.ts` §`QualitySettings.presence` says why giving it up is safe.
    props.camera?.throttlePresence(settings.presence);
  }, [qualityLevel, realisticRung, props.camera]);

  useEffect(() => {
    // #514 part 3. The ladder is the game's and no other screen runs one, so
    // what it withdrew is handed back when the game lets go of the camera —
    // on unmount, and to the OLD camera when the prop is replaced (the effect
    // above then throttles the new one from the rung the ride is on). Until
    // #514 a phone that stepped down in a game ride left presence `unknown`
    // for a workout on the Ride screen afterwards, with nothing saying so.
    // That was the safe direction — `unknown` never pauses — but it silently
    // undid #390 for the next ride.
    const camera = props.camera;
    return () => {
      camera?.throttle(true);
      camera?.throttlePresence(true);
    };
  }, [props.camera]);

  /**
   * *End ride*, and back on the stage — #2349: open the question, and say it
   * through the HUD's one region, as a press's answer (#445: the HUD speaks
   * through nothing else). Nothing about the ride changes.
   */
  const askToEnd = (): void => {
    setEndAsk('ask');
    setEndAtFinish(false);
    setAnnouncement(`${END_RIDE_TEXT.askLabel} ${endQuestionSentence(props.trainer)}`);
  };
  /** *Keep riding*, Escape and back with the question open: close it, and nothing else. */
  const keepRiding = (): void => {
    setEndAsk(undefined);
    setEndAtFinish(false);
  };
  // #4362: but not while a realistic ride is held on its loading screen. It
  // has started nothing, so there is nothing to ask about: Back leaves, and
  // leaving ends the wait (`teardown`).
  const askedBeforeLeaving = onTheStage && worldLoading === undefined;
  useRideBack(askedBeforeLeaving, () => {
    if (endAsk === undefined) {
      askToEnd();
    } else {
      keepRiding();
    }
  });
  // #2349's review, B2: the browser's Back, or an address typed into the bar,
  // would unmount this stage and end the ride through the cleanup's
  // `teardown`. The shell's router asks here first and puts the address back
  // (`shell/ride-leave.ts`), so it OPENS the question — and, with it open, is
  // *Keep riding*, as Android's back is just above (#2356: the two platforms
  // used to differ). Nothing is released until *Save ride* or *Discard ride*.
  useRideLeave(askedBeforeLeaving, () => {
    if (endAsk === undefined) {
      askToEnd();
    } else {
      keepRiding();
    }
  });
  // A real unload — the tab closed, a reload — is past any question this page
  // can draw: the browser's own generic prompt is all it allows.
  useRecordingGuard(onTheStage);
  /**
   * An answer that ends the ride — #2349: *Save ride*, or *Discard ride*
   * confirmed. The game ride ends exactly as *End ride* ended it before the
   * question existed — the race's result kept, `teardown`'s release of the
   * gradient first, back to the picker — and then the recording under it, if
   * any, is ended through the ride controller's own Stop: saved, with its
   * result card on the Ride screen, or deleted from this device.
   *
   * ⚠️ `teardown` BEFORE the recording ends, so the ride's race outcome and
   * its part lap reach the recording (`gameRideEnded`, `courseLine`) before it
   * is saved with them.
   */
  const endRide = (answer: 'save' | 'discard' | 'end'): void => {
    // #2381's review (round 3): *End ride*, the one-step answer for a ride
    // with nothing recorded, NEVER discards. A recording that turned up
    // since the question was drawn (a room reaching `joined` fires
    // `recordRoomRide`) is asked about afresh — *Save ride*, or *Discard
    // ride* with the owner's warning — and nothing ends on this press.
    if (answer === 'end' && props.trainer?.rideRecording?.() !== undefined) {
      askToEnd();
      return;
    }
    // #785: a race the room said is over has a result, shown on the
    // picker once the ride has ended — and only then. A race the rider
    // left while it ran has one too, kept for them: the picker offers
    // to ask for it, and the instance answers once the race is over
    // (#785's review, N5).
    const over = roomRef.current?.race();
    const roomId = roomIdRef.current;
    if ((over?.kind === 'finished' || over?.kind === 'running') && roomId !== undefined) {
      const { wattSeconds, seconds } = raceWattsRef.current;
      setRaceOver({
        roomId,
        finishers: over.kind === 'finished' ? over.order.length : undefined,
        ownWatts: seconds > 0 ? wattSeconds / seconds : undefined,
      });
    }
    const trainerPort = props.trainer;
    const recorded = trainerPort?.rideRecording?.() !== undefined;
    teardown();
    setEndAsk(undefined);
    setEndAtFinish(false);
    // #2392's review: a ride ended while its town loaded has no round waiting.
    // ⚠️ No test can see this line (#2395): the HUD's notice is its one reader,
    // and it goes with the ride; the next press sets it afresh. A reader that
    // outlives the ride needs a test that deletes this line and goes red.
    setTownLoading(false);
    setPhase('choosing');
    setChosen(undefined);
    // PR #2113: a preview ends back on an ordinary picker, a new screen.
    if (preview !== undefined) onPreviewEnd();
    if (!recorded) {
      setRideEnded('not-recorded');
      return;
    }
    if (answer === 'save') {
      setRideEnded('saved');
      // #2349's review: `confirmStop` fails closed and rethrows. The
      // checkpoint is still on the device and the Ride screen offers it back,
      // so the picker says so rather than leaving "being saved" standing.
      trainerPort?.saveRideRecording?.().catch(() => {
        setRideEnded('not-saved');
      });
      return;
    }
    trainerPort
      ?.discardRideRecording?.()
      .then((gone) => {
        setRideEnded(gone ? 'discarded' : 'not-deleted');
      })
      // #2349's review: a discard that threw failed closed — the ride is
      // still on this device — which is the "Not deleted" sentence's case.
      .catch(() => {
        setRideEnded('not-deleted');
      });
  };

  // #4362: the loading screen, over the whole stage, and the one way off it.
  const loading =
    worldLoading === undefined ? null : (
      <RealisticLoading
        simpleOffered={worldLoading.simpleOffered}
        sceneryOffered={worldLoading.onlyScenery}
        onSimple={() => {
          // #4375: the simple world keeps the load going, for the next ride.
          worldLeaveRef.current = undefined;
          worldWaitRef.current?.end({ kind: 'simple' });
        }}
        onWithoutScenery={() => {
          sceneryWaitRef.current?.end({ kind: 'without-scenery' });
        }}
        simpleRef={simpleButtonRef}
        sceneryRef={sceneryButtonRef}
        statusRef={loadingStatusRef}
      />
    );
  if (!onTheStage && loading !== null) {
    // Stage 1 (`realistic-start.ts`): before the ride is built. The same
    // element is the first child of the stage below, so it is not mounted
    // again — nor said again — when stage 2 builds the stage under it.
    return (
      <section className="oyl-game oyl-game--riding" aria-label="Trainer game">
        {loading}
      </section>
    );
  }
  if (!onTheStage && preview !== undefined) {
    // PR #2113: the preview's own screen, between the press and its first
    // frame — never a picker, whose Ride this screen has no trainer for.
    return <p role="status">Starting the preview…</p>;
  }
  if (!onTheStage) {
    // One snapshot read for both notices, so they describe the same moment.
    const trainerNow = props.trainer?.readTrainer();
    // #3303, ADR 0101 D-1: whether a group ride is offered is read here, as
    // the trainer notice is: a workout started on the Ride screen, or the
    // draft switched off in Settings, is seen at once. A loop is offered one
    // (#3369).
    const groupUnavailable = groupRideUnavailable(
      trainerNow?.kind === 'workout',
      readSoloDraftChoice(deviceStorage()),
    );
    return (
      <>
        {rideEnded === undefined ? null : <RideEndedNotice ended={rideEnded} />}
        {openWorld?.kind === 'reading' ? (
          // #2896: the start's blocks are being read; the card follows.
          <p role="status">Reading the map round your open-world start…</p>
        ) : openWorld?.kind === 'refused' ? (
          // #2896: names the constraint, never the start (ADR 0004 D). Polite,
          // as every refusal here is: nothing it says interrupts (#394).
          <p role="status">{describeOpenWorldRefusal(openWorld.refusal, units)}</p>
        ) : null}
        {raceOver === undefined || props.rooms === undefined ? undefined : (
          // #785: the result of the race this rider just rode, once the room
          // said it was over — and never while it ran.
          <RaceResult
            rooms={props.rooms}
            roomId={raceOver.roomId}
            finishers={raceOver.finishers}
            ownWatts={raceOver.ownWatts}
          />
        )}
        <RoutePicker
          // #2362: the level the Delivery picker opened this on, first, as a card.
          // #2896: and the open-world ride's first view, first of all, once read.
          routes={
            routes === undefined ? undefined : [...openWorldRoutes, ...levelRoutes, ...routes]
          }
          // #940: the card the rider chose, kept here so it survives a ride.
          picked={picked}
          // #2579: Delivery's own setup, from its course picker, until the
          // rider asks for the whole one.
          focus={deliveryFocused ? 'delivery' : undefined}
          onAllOptions={() => {
            setDeliverySetup(false);
          }}
          onPick={setPicked}
          units={units}
          // ⚠️ Read **here** rather than reusing the ride's captured state: a
          // workout started or ended on the Ride screen changes what is true
          // before the next press. A snapshot read, so it costs a property access
          // per render and never opens a connection — and asks nothing (#503).
          trainerNotice={trainerRoadNotice(trainerNow ?? NO_GAME_TRAINER, 'before-ride')}
          // #509: whether the press has asked and the trainer has not answered.
          asking={asking}
          // #503: what the press on Ride will do to the trainer, said before it.
          trainerPromise={trainerRoadPromise(trainerNow ?? NO_GAME_TRAINER)}
          // #475: a snapshot read for the trainer notice's reason — a rider who
          // changes the choice in Settings and comes back sees it here at once.
          worldChosen={readRealisticWorldChoice(deviceStorage())}
          // #1539: the one line about the chosen route's corridor.
          corridor={corridorState}
          // #2362: the level the Delivery picker opened this on: its card, its
          // credit beside it (ADR 0065 D-6.5), and its world.
          level={
            level === undefined
              ? undefined
              : {
                  routeId: level.route.id,
                  credit: OSM_ATTRIBUTION,
                  houses: level.file.round.houses,
                  // #2970: how many of them get no parcel, so the setup says the round the HUD counts.
                  noDelivery: noDeliveryCount(
                    level.file.round.houses,
                    level.file.round.noDeliveryShare,
                  ),
                  // #2578: the round's weather, the level's own unless chosen.
                  weather: {
                    own: level.file.round,
                    chosen: levelWeather,
                    onChoose: setLevelWeather,
                  },
                }
          }
          releaseNotice={trainerNow?.releaseFault}
          withGhost={withGhost}
          onGhost={chooseOwnGhost}
          withRiderGhost={withRiderGhost}
          onRiderGhost={chooseRiderGhost}
          riderGhostOffered={port?.riderGhostOffered?.() === true}
          riderGhostProblem={riderGhostProblem}
          withPacer={withPacer}
          onPacer={choosePacer}
          // #2712: the AI pacer, offered only where this device's instance can
          // be sealed to; absent, never drawn and nothing sent.
          aiPacer={
            port?.aiPacer?.offered() === true
              ? {
                  on: withAiPacer,
                  onChange: chooseAiPacer,
                  status: aiPacerStatus,
                  onConsent: consentToAiPacer,
                  onWithdraw: withdrawAiPacer,
                }
              : undefined
          }
          // #2967: the rider's own Draft, beside the pacer. Whether the device
          // drafts at all is read here, as the world is, so a switch changed in
          // Settings is seen at once.
          draft={{
            on: withDraft,
            onChange: chooseDraft,
            onDevice: readSoloDraftChoice(deviceStorage()),
          }}
          intensity={intensity}
          onIntensity={setIntensity}
          choice={pacerChoice(withPacer, intensity)}
          withWind={withWind}
          onWind={setWithWind}
          windSpeed={windSpeed}
          onWindSpeed={setWindSpeed}
          windFrom={windFrom}
          onWindFrom={setWindFrom}
          air={windChoice(withWind, windSpeed, windFrom, units)}
          windUnit={speedUnit(units)}
          position={position}
          onPosition={setPosition}
          // #3281: the ride's light and weather, kept on the device.
          sky={{ chosen: rideSky, onChoose: chooseRideSky }}
          // #1818: a Delivery round, with the week this device kept, read
          // here for `worldChosen`'s reason: a round ridden since is seen at once.
          delivery={{
            chosen: withDelivery,
            onChoose: chooseDelivery,
            // #2362: on a level, its round's houses stand for the day's.
            week: ((week) =>
              level !== undefined && picked === level.route.id
                ? { ...week, houses: level.file.round.houses }
                : week)(readDeliveryProgress(keptStorage())),
            // #2294: what each saved route holds for the round, as counted. A
            // level's own count is its offer's (#2362, `level` above), in
            // either world.
            courses,
          }}
          // #3303, ADR 0101 D-1: a group ride, beside the pacer, offered as
          // `groupUnavailable` above says.
          groupRide={{
            chosen: groupSetup.on,
            onChoose: chooseGroup,
            speed: groupSetup.speed,
            onSpeed: chooseGroupSpeed,
            bots: groupSetup.bots,
            onBots: chooseGroupBots,
            pull: groupSetup.riderPullSeconds,
            onPull: chooseGroupPull,
            kind: groupSetup.kind,
            onKind: chooseGroupKind,
            coaching: groupSetup.level,
            onCoaching: chooseGroupLevel,
            fade: groupSetup.fade,
            onFade: chooseGroupFade,
            // #3447: a loop's average is each lap's, and the chooser says so.
            loop: groupCourse?.loop === true,
            speedUnit: speedUnit(units),
            suggested: groupSuggested === undefined ? undefined : String(groupSuggested),
            asked:
              groupUnavailable === undefined ? groupAsked : { ride: undefined, problem: undefined },
            unavailable: groupUnavailable,
            // #3425: the first-ride walkthrough, offered unprompted until seen.
            walkthrough:
              groupWalkthrough === undefined
                ? undefined
                : {
                    choice: groupWalkthrough,
                    seen: groupSetup.walkthroughSeen,
                    onSkip: seeGroupWalkthrough,
                  },
          }}
          // #1907: a lap race, offered on a loop; the assisted setting read
          // here, as the week is, so one changed in Settings is seen at once.
          lapRace={{
            chosen: withLapRace,
            onChoose: chooseLapRace,
            choice: lapRaceChoice,
            onChoice: setLapRaceChoice,
            assisted: lapRaceAssisted(keptStorage()),
            // #2710: AI bots, only while the rider's instance offers them.
            ...(tacticsStatus?.kind === 'offered'
              ? {
                  ai: {
                    instance: tacticsStatus.instance,
                    modelAddress: tacticsStatus.modelAddress,
                    consented: tacticsStatus.consented,
                    // #4004: the project's hosted instance's AI service, worded as one.
                    ...(tacticsStatus.hosted === true ? { hosted: true as const } : {}),
                    onConsent: () => {
                      consentToTactics(tacticsStatus);
                    },
                    onWithdraw: () => {
                      consentToTactics(undefined);
                    },
                    problem: tacticsProblem,
                  },
                }
              : {}),
          }}
          // #2293: the built-in circuits, beside the race they are raced in,
          // with the OpenStreetMap credit the chooser cannot import.
          circuits={{ circuits, credit: OSM_ATTRIBUTION }}
          // #4335: the built-in presets, beside the rider's own routes, with the
          // OpenStreetMap credit the chooser cannot import (ADR 0112 D-5.1).
          presets={{ presets, credit: OSM_ATTRIBUTION }}
          onStart={start}
          previewRefused={previewRefused}
          // PR #2113: *Preview without a trainer*, on an ordinary screen only.
          onPreview={
            onPreview === undefined
              ? undefined
              : (route, rider, sitting) => {
                  // PR #2113's review: never while a press of *Ride* is
                  // still starting — the trainer may be being asked for
                  // control, and the preview's new screen would leave a
                  // control granted to this one with nothing to release it.
                  if (startingRef.current) return;
                  // The tablet check on PR #3261: and what the picker had
                  // read, which the press holds to this route's own.
                  onPreview({
                    rider,
                    routeId: route.id,
                    position: sitting,
                    corridor: corridorStateRef.current,
                  });
                }
          }
          // #1221: whether this ride will be saved, said under Ride. The
          // recorder's moving time is subscribed (`useRideMovingSeconds`), so
          // a recording started here or on the Ride screen is seen at once.
          recording={recordingOfferOf(props.trainer, movingSeconds)}
        />
        {/*
          #784, #785: a room on one of the rider's own routes, or one a friend
          shared by its code. Ridden with no ghost, no pacer and no wind — a
          room rides everybody alike (ADR 0028 D-1, D-7.4) — at the room's
          own riding position.
          #4590, ADR 0115: or on a built-in course, the circuits and the
          presets, which the panel lists after the rider's own routes.
          #2579: not on Delivery's own setup, whose round is ridden solo
          (DL9), unless a room is already entered; the whole setup offers it.
        */}
        {!offered.instance || (deliveryFocused && entered === undefined) ? null : (
          <RoomPanel
            rooms={props.rooms}
            routes={routes ?? []}
            builtIn={roomCourses}
            weightDeclared={!riderMassFor(props.riderMass).assumed}
            position={position}
            entered={entered}
            onEnter={setEntered}
            draftStrength={roomStrength}
            onDraftStrength={setRoomStrength}
            onRide={(room) => {
              void start(
                {
                  id: roomRouteId(room.roomId),
                  name: 'The room’s route',
                  profile: room.profile,
                  attempts: 0,
                },
                false,
                undefined,
                undefined,
                room.ridingPosition,
              );
            }}
          />
        )}
      </>
    );
  }

  const sensors = port?.readSensors() ?? NO_SENSORS;
  /**
   * Whether the HUD shows the rider standing — #3621's re-review: a rider
   * standing with a held group reads no speed. The simulation keeps the speed
   * they had, which the frames after a resume ride on from; shown, it was a
   * rider standing still at their coasting speed through an auto-pause. Not
   * through the frames a resume pressed here takes to answer: the speed
   * would blink. @see standingStill
   *
   * #3693: and a solo ride's rider, standing under the recorder's auto-pause
   * as the loop holds them, from the same {@link soloRideStands} and this
   * render's `sensors`. Never `resuming` here: that is excluded below.
   */
  const shownStanding =
    (groupRideRef.current?.held === true ||
      (phase === 'riding' &&
        soloRideStands(
          { group: groupRideRef.current, room: roomRef.current },
          { paused: recordingPaused, byRider: recordingPausedByRider, resuming: false },
          sensors.rider,
        ))) &&
    !resumingRecording;
  // #785: where the race is, read during render like `sensors` — the tick's
  // `setState` is what schedules this render.
  const race = roomRef.current?.race();
  // #875: the room's voice link, while it is shown (`room-voice.ts`).
  const voiceLink = voiceLinkShown(voiceNotice, race, state?.elapsed ?? 0, STANDING_NOTICE_SECONDS);
  // #785: *Start the race*, offered to the rider who made the room and to
  // nobody else (the owner's ruling of 2026-09-30), while the race waits.
  const startRace =
    race?.kind === 'waiting' && props.rooms !== undefined && madeTheRoomRef.current ? (
      <Button
        size="ride"
        unavailable={starting === 'asking'}
        onClick={() => {
          const rooms = props.rooms;
          const roomId = roomIdRef.current;
          if (starting === 'asking' || rooms === undefined || roomId === undefined) {
            return;
          }
          setStarting('asking');
          void rooms.start(roomId).then((answer) => {
            setStarting(
              answer.kind === 'started'
                ? undefined
                : answer.kind === 'refused' && answer.reason === 'account-unconfirmed'
                  ? 'unconfirmed'
                  : 'refused',
            );
          });
        }}
      >
        Start the race
      </Button>
    ) : undefined;
  // The countdown's seconds are read on the loop's own clock.
  const renderedAt = (props.now ?? (() => performance.now()))();
  // #2546: a solo lap race's countdown, in the room's words, from what the
  // last frame left of it — and, paused on the line, that it waits for the
  // rider, which a room's does not.
  const soloRace = lapRaceRef.current;
  const raceWords =
    race !== undefined
      ? raceNotice(race, renderedAt, madeTheRoomRef.current, raceWentAtRef.current)
      : soloRace === undefined
        ? undefined
        : phase === 'paused' && lapRaceCounting(soloRace)
          ? RACE_TEXT.pausedCounting(Math.ceil(soloRace.countdownLeftMs / 1000))
          : raceNotice(
              countdownRace(soloRace.countdownLeftMs, renderedAt),
              renderedAt,
              false,
              raceWentAtRef.current,
            );
  // ⚠️ Read during render rather than held in state — see {@link gradientRef}.
  // The tick's own `setState` is what schedules this render, so it is fresh.
  const gradient = gradientRef.current?.state();
  // #585: read during render, like `sensors` above — the tick's `setState` is
  // what schedules this render, so it is as fresh as the frame.
  const rescue = props.trainer?.workoutRescue();
  const eased = easedText(rescue);
  // #647: read during render, like `rescue` — a later successful ask for the
  // recording service clears it mid-ride.
  const mayStop = props.trainer?.recordingMayStop() ?? false;
  // #2349: the recording under this ride, for the question's *Save ride* —
  // read during render like `mayStop`, so a ride that has just recorded its
  // first second is offered it.
  const recordedUnder = props.trainer?.rideRecording?.();
  // ⚠️ **ONE notice cell on a phone, so the Eased notice takes it from the
  // road notice while a rescue is in force** — PR #599's review, finding B1.
  // A running workout ALWAYS has a road notice, and on a phone both sentences
  // share the route panel's cell (`theme.css` §"WHERE THERE IS NO FREE
  // CELL"): measured in the pinned Chromium, the two together were 309 px tall
  // at 844×390 and 736×360 and pushed *Pause* and *End ride* below the stage —
  // a stalled rider who could not reach End ride — and upright they ran over
  // the rider. So while the workout is eased the road notice is not on the HUD
  // at all, its *Trainer notice* control included, and comes back, in
  // whatever state the rider's choice and the ride's clock give it, once the
  // rescue clears. Nothing a rider needs is lost: the Eased sentence ends in
  // the road notice's own way out (*"End the workout on the Ride screen"*),
  // the road notice was said at the start of the ride, and a target held at
  // the trainer's lowest is not a road being felt either way.
  // `ride-conditions.browser.spec.ts` §"#585" measures it at every overlay viewport.
  //
  // ⚠️ #647 — #693's review, N2: **the same, on the narrowest upright
  // phones, while the ride may stop with the screen off.** That notice is
  // never put away, and there the two together ran over the rider however the
  // road notice got open — on its own for the first seconds of a ride, or by
  // the rider's *Trainer notice* press. So there, and only there
  // (@see ONE_NOTICE_ONLY_QUERY), the road notice and its control are off the
  // HUD while the refusal stands, #585's trade: it was said at the start of
  // the ride, it is about the hills rather than about the ride being lost, and
  // it comes back the moment the recording service does. Everywhere else it
  // behaves exactly as it does without the refusal.
  // #2381: this ride is not being recorded — for its first
  // STANDING_NOTICE_SECONDS, the road notice's own time open (#437).
  //
  // ⚠️ Round 3 (the review of 4f726fde), measured: **in its tallest stack —
  // the longest cause, the road notice and #647's *Keep the screen on* — the
  // cell ran off a phone in landscape** (844×390, 736×360), pushing *Pause*
  // and *End ride* below the stage, and upright at 360×752 it ended 34 px
  // above the rider. So, #585's and #693's trade again:
  // - while it stands ON A PHONE (@see SHORT_OF_SPACE_QUERY: the owner's
  //   ruling on round 3, "only where space is short"), the road notice is not
  //   on the HUD, its control included. That notice was said at the start of
  //   the ride and is about the hills; this one is about the ride not being
  //   kept. It comes back, in whatever state the rider's choice and the
  //   ride's clock give it, once this one has gone. On a tablet both show:
  //   measured, the stack clears everything there.
  // - on the narrowest upright phones while the ride may stop with the screen
  //   off (@see ONE_NOTICE_ONLY_QUERY), the cell holds that one sentence,
  //   which is never put away, and this one is off the HUD. It is still SAID
  //   once (`not-recording` is in `announce.ts` §`ALWAYS_SPOKEN`), and the
  //   dashed *Moving* stays.
  // `ride-notices.browser.spec.ts` §"#2381" measures both, both ways.
  const notRecordedShown =
    notRecorded !== undefined &&
    (state?.elapsed ?? 0) < STANDING_NOTICE_SECONDS &&
    !(mayStop && narrowUpright);
  const roadNotice =
    eased === undefined && !(mayStop && narrowUpright) && !(notRecordedShown && shortOfSpace)
      ? trainerRoadNotice(trainer, 'riding')
      : undefined;
  // #437: open for the first STANDING_NOTICE_SECONDS of ride, then out of the
  // way unless the rider asks for it — on the RIDE's clock (`elapsed`, the
  // wall clock: frozen on screen while the game is paused, and on resume it
  // counts the whole pause, so a long pause puts the notice away).
  const noticeOpen =
    noticeChoice === 'open' ||
    (noticeChoice === 'auto' && (state?.elapsed ?? 0) < STANDING_NOTICE_SECONDS);
  // #1906: a lap race as the HUD reads it, from the state this render draws:
  // the rider's W/kg at their own mass (never watts, ADR 0060 D-12.2).
  /**
   * #1911: a room's lap race on the HUD, from the room's newest frame — its
   * standings panel is the room's own (`roomFrame`), so no entrant is named
   * here — or `undefined` before the room's first frame.
   */
  const roomRaceStateNow =
    roomLapRaceRef.current === undefined
      ? undefined
      : roomLapRaceState(roomLapRaceRef.current, roomRef.current?.lapRace());
  const roomLapRaceHud: LapRaceHud | undefined =
    roomRaceStateNow === undefined || roomLapRaceRef.current === undefined
      ? undefined
      : {
          race: roomRaceStateNow,
          riderId: String(roomLapRaceRef.current.riderId),
          entrants: {},
          riderWattsPerKilogram: undefined,
          speedMetresPerSecond: state?.ride.speed ?? 0,
        };
  /**
   * #2386: the riders near this one, on a free ride only — no room, no lap
   * race, no group ride, no Delivery round and no workout, each of which has
   * a panel or a strip of its own or, in a room, no list at all (ADR 0051
   * D-3). The pacer is the one rider this device knows of there
   * (`hud/nearby-riders.ts`).
   */
  const nearbyNow = (() => {
    if (
      roomRef.current !== undefined ||
      (captureWorkoutGraph ?? props.trainer?.runningWorkout?.()) !== undefined ||
      lapRaceRef.current !== undefined ||
      groupRideRef.current !== undefined ||
      deliveryRef.current !== undefined
    ) {
      return undefined;
    }
    const pacer = pacerEntrant(state?.bot);
    if (state === undefined || pacer === undefined) return undefined;
    const power = state.input.live ? (state.input.power as number) : undefined;
    const mass = props.riderMass as number | undefined;
    return nearbyRiders(
      {
        distanceMetres: state.ride.distance,
        speedMetresPerSecond: state.ride.speed,
        wattsPerKilogram: power === undefined || mass === undefined ? undefined : power / mass,
      },
      [pacer],
      unitsRef.current,
    );
  })();
  const riderLapRaceHud = (race: LapRaceRide): LapRaceHud => {
    const power = state?.input.live === true ? (state.input.power as number) : undefined;
    const mass = riderMassFor(props.riderMass).mass as number;
    return lapRaceHud(race, {
      wattsPerKilogram: power === undefined ? undefined : power / mass,
      speed: state?.ride.speed ?? 0,
    });
  };
  return (
    // ⚠️ **`oyl-game--riding` is the stage — #423.** `theme.css` makes it fill
    // the viewport and lays the HUD over the world. It is a modifier rather
    // than the base class because `browser/ride.browser.spec.ts` takes it
    // *off* for its control: the same markup without it is the stacked page
    // #419 measured, with *Pause* below the fold, and a gate that could not see
    // that would be green over anything.
    <section className="oyl-game oyl-game--riding" aria-label="Trainer game">
      {loading}
      <canvas
        ref={canvasRef}
        className="oyl-game__world"
        // The world is decorative in the accessibility sense: everything it
        // conveys is also in the HUD over it, as text. Marking it so is more
        // honest than an alt text describing a scene that changes every frame.
        aria-hidden="true"
      />
      {/* #783: the other riders' names on the road, laid over the world by
          `name-tags.ts`. Hidden for the world's reason: each is on the HUD as
          text too — the followed rider's, and a race's standings. */}
      <div ref={namesRef} className="oyl-game__names" aria-hidden="true" />
      {/* #2755: a marker at the world's edge for a pacer or a ghost out of
          view, laid over the world by `off-screen-marker.ts`. Hidden, with no
          live region: the HUD's gap field says the same as text. */}
      <div ref={offScreenRef} className="oyl-game__off-screens" aria-hidden="true" />
      <HudPanel
        // #4362's review: inert while the loading screen covers it.
        inert={worldLoading !== undefined}
        // #2982: the view the loop followed, and the ride on it at its own
        // distance — the profile and the odometer every reader in the loop read.
        profile={rideRoad?.profile ?? chosen.profile}
        announcement={announcement}
        state={standingStill(
          rideRoad === undefined ? state : alongRoad(state, rideRoad.origin),
          shownStanding,
        )}
        // #2990: and no "to go" or route length on it, which a view's end is not.
        openEnded={rideRoad?.follower !== undefined}
        // #3013, ADR 0088: an open-world ride's next junction, as the rider
        // stands on this frame, and where a press goes: the junction choice,
        // at the rider's distance as it is pressed. Keys, a bar remote, a pad
        // and a tap all reach it through the HUD (#2898).
        junction={(() => {
          const choice = junctionRef.current;
          return choice === undefined
            ? undefined
            : {
                prompt: choice.prompt(state.ride.distance),
                // #3058: a U-turn, a dead end or a press with no junction near.
                notice: choice.notice(state.ride.distance),
                press: (turn: TurnPress) => {
                  choice.press(
                    turn,
                    simulationRef.current?.state.ride.distance ?? state.ride.distance,
                  );
                  // Drawn at once, without waiting for the loop's next frame.
                  setJunctionPresses((presses) => presses + 1);
                },
              };
        })()}
        // #3307, ADR 0101 D-3.7: a group ride's pull-off press and sit-in
        // choice, as the line stands on this frame, and where each goes: the
        // group's session, which the next simulation step reads. A key, a
        // tap and a pad all reach it through the HUD. Neither is handed to
        // the simulation, the gradient session or the trainer's port (D-6.5).
        groupRideInput={(() => {
          const grouped = groupRideRef.current;
          return grouped === undefined
            ? undefined
            : {
                onFront: grouped.role === 'on-front',
                // #3493: off the front, the button says why it is unavailable.
                ahead: grouped.role === 'off-the-front',
                sittingIn: grouped.sittingIn,
                pullOff: () => {
                  const now = groupRideRef.current;
                  if (now !== undefined) groupRideRef.current = pressGroupPullOff(now);
                },
                sitIn: (sittingIn: boolean) => {
                  const now = groupRideRef.current;
                  if (now === undefined) return;
                  groupRideRef.current = setGroupSitIn(now, sittingIn);
                  // Drawn at once, without waiting for the loop's next frame.
                  setGroupChoices((choices) => choices + 1);
                },
                // #3631: the pull's length, a step a press, from a tap or a pad.
                pullSeconds: grouped.riderPullSeconds,
                pullLength: (change) => {
                  const now = groupRideRef.current;
                  if (now === undefined) return;
                  groupRideRef.current = changeGroupPullLength(now, change);
                  setGroupChoices((choices) => choices + 1);
                },
                // #3424: the group's target a step slower or faster. The press
                // asks the plan of the road left of the ride's own planner,
                // which solves it off this thread; the frame loop takes it.
                // A newer press overtakes one not yet solved.
                targetLimit: grouped.targetLimit,
                changeTarget: (change) => {
                  const now = groupRideRef.current;
                  if (now === undefined) return;
                  const pressed = pressGroupTarget(now, change, unitsRef.current);
                  groupRideRef.current = pressed;
                  const want = groupRetargetWant(pressed);
                  if (want !== undefined && pressed.retarget !== now.retarget) {
                    groupRetargetPlanner().want([want]);
                  }
                  setGroupChoices((choices) => choices + 1);
                },
              };
        })()}
        cadence={sensors.cadence}
        heartRate={sensors.heartRate}
        // #1111: the RECORDER's moving time — never the simulation's
        // `elapsed`, which is a second clock that does not know about the
        // recorder's auto-pause. @see useRideMovingSeconds
        // #3152: a capture ride's, kept in memory, since it records nothing.
        movingSeconds={captureFigures?.seconds ?? movingSeconds}
        // #2072: and the elapsed time, the recorder's again — pauses included.
        elapsedSeconds={captureFigures?.seconds ?? elapsedSeconds}
        // #1312: and the lap's, the recorder's again. @see useRideLapSeconds
        // #3153, the review of PR #3160: a capture's from its last line.
        lapSeconds={captureFigures?.lapSeconds ?? lapSeconds}
        // #2263: and the lap's average power so far, the recorder's again.
        lapPower={captureFigures === undefined ? lapPower : captureFigures.lapPower}
        // #2080: and every lap it has stated, for the lap splits panel.
        laps={rideLaps}
        // #2076: the ride so far, the recorder's again. @see useRideTotals
        rideTotals={captureFigures?.totals ?? rideTotals}
        // #2078: the last ten minutes, written once a second by the loop.
        recent={recentTrace}
        // #2079: the rider's panels and text size.
        layout={hudLayout}
        // #2593: the climb callout's sentence is live only where the HUD's
        // one region does not say climbs, so a climb is never said twice.
        climbCalloutLive={!climbsSpoken(announcementsRef.current)}
        // #2420: power as a 3 s average or instant, as the rider chose.
        shownPower={{
          view: powerView(hudLayout),
          average: powerAverageRef.current.average,
        }}
        // #2077: the rider's W/kg from the weight the physics rides (`undefined`
        // when none is set, never the default), and the zone indicator from
        // their own threshold and the recorder's time in each zone.
        riderMass={props.riderMass}
        thresholdPower={thresholdPower}
        powerZoneTime={powerZoneTime}
        chases={chasedGaps(
          state,
          ghostRef.current,
          outcomeRef.current,
          ghostRiderRef.current,
          outcomeDraftedRef.current,
        )}
        // #2425: a solo ride's draft, from the simulation's own `k` — only
        // when the rider's display preference shows it (ADR 0066 D-6, R-13).
        // #2967: a draft the rider declined in *Your ride* reads *Off*, and
        // says it was their choice, under the same display preference.
        {...(state.soloDraft === undefined || !draftShownRef.current
          ? draftDeclinedRef.current && draftShownRef.current
            ? { soloDraft: 'off' as const }
            : {}
          : {
              soloDraft: soloDraftPercent(state.soloDraft.k),
              // #2426: in the draft by the simulation's own `draftEvent` state.
              soloInDraft: state.soloDraft.inDraft,
            })}
        // #2864, the owner's ruling of 2026-11-20: the AI pacer's power, the
        // watts its tick rode on the last step, and what it is doing.
        {...(modelPacerRef.current === undefined
          ? {}
          : { aiPacer: { watts: state.bot?.power, doing: pacerDoingRef.current } })}
        // #331: whose ghost this is, and the way to stop racing it — only for
        // another rider's, which the rider chose and may want gone.
        ghostStop={
          ghostRiderRef.current === undefined
            ? undefined
            : {
                rider: ghostRiderRef.current,
                onStop: () => {
                  ghostRef.current = undefined;
                  ghostRiderRef.current = undefined;
                  outcomeRef.current = undefined;
                },
              }
        }
        // #783: a count and ONE chosen gap on a room ride — and, in a race,
        // the room's standings (#1347, ADR 0051).
        {...(roomRef.current === undefined
          ? {}
          : {
              room: {
                ...(roomFrameRef.current?.hud ?? { nearby: 0 }),
                // #787: the draft field only when the rider's setting shows it.
                draftShown: draftShownRef.current,
                // #2426: the shelter mark, from the one state the spoken cue follows.
                inDraft: inDraftRef.current,
              },
            })}
        standings={
          roomFrameRef.current?.standings ??
          (lapRaceRef.current === undefined
            ? undefined
            : {
                ...lapRaceStandings(riderLapRaceHud(lapRaceRef.current)),
                // #2710, #2868: only that AI bots are not available (D-6.3); that
                // they race is said before the race and in the notice cell.
                note: lapRaceStandingsNote(lapRaceRef.current),
              })
        }
        // #2386: the riders near this one, on a free ride.
        nearby={nearbyNow}
        // #1816: the round on the HUD — its houses and its score, crashes in
        // it — and the throw control and the lane keys (#1853), only on a
        // ride running a round.
        {...(deliveryRef.current === undefined
          ? {}
          : {
              delivery: {
                round: deliveryRef.current.round,
                week: deliveryRef.current.week,
                score: deliveryRef.current.score,
                // #2454: "Crashed" on the HUD while a crash is drawn.
                crashed: crashShownRef.current !== undefined,
                // #2577: what the latest parcel did, while it is shown.
                landed: deliveryRef.current.landed.at(-1),
                // #2453: where the next house is, so the rider knows where to throw.
                next: nextHouse(deliveryRef.current),
                // #2970: a level's round is not the week's, so no day under the score.
                onLevel: deliveryRef.current.onLevel,
              },
              throwing: throwPortRef.current,
              steering: steerPortRef.current,
              // #1827: a paired controller, and the lane its angle asks for.
              ...(props.controller === undefined
                ? {}
                : { controller: props.controller, lanes: lanePortRef.current }),
            })}
        // #1906: the lap race on the HUD — place, lap, item, standings — and
        // its lane keys and item control, only on a ride running one.
        // #1911: and a room's, read from the room's newest frame, with the
        // rider's lane and item as predicted until the room answers.
        {...(lapRaceRef.current !== undefined
          ? {
              lapRace: riderLapRaceHud(lapRaceRef.current),
              steering: steerPortRef.current,
              items: itemPortRef.current,
            }
          : roomLapRaceHud === undefined
            ? {}
            : {
                lapRace: roomLapRaceHud,
                steering: steerPortRef.current,
                items: itemPortRef.current,
              })}
        // #3305, ADR 0101: a group ride's role strip — place in the line, the
        // gap or the pull's countdown, the group's speed now and the average
        // chosen — only on a ride with a group. Read during render, as the
        // race above is; dashes while the power reading is not live.
        groupRide={
          groupRideRef.current === undefined
            ? undefined
            : groupRideStrip(
                groupRideRef.current,
                state?.input.live === true,
                // #3422: in Quiet the strip carries the cue offered this frame, as the announcer is.
                // #3425: a walkthrough line is the cue line's, never the strip's.
                {
                  cue:
                    groupCueOfferedRef.current === undefined ||
                    'walkthrough' in groupCueOfferedRef.current
                      ? undefined
                      : groupCueOfferedRef.current,
                },
              )
        }
        onFollowNext={
          roomRef.current === undefined || (roomFrameRef.current?.remoteRiders.length ?? 0) === 0
            ? undefined
            : () => {
                const memory = roomStateRef.current;
                memory.following = nextToFollow(
                  memory.following,
                  roomFrameRef.current?.remoteRiders ?? [],
                );
              }
        }
        // #789: *Report* the followed rider, by their seat, under the name the
        // gap field shows — the room's own report route (`room-port.ts`).
        report={(() => {
          const room = roomRef.current;
          const riderId = roomStateRef.current.following;
          const chosen = roomFrameRef.current?.hud.chosen;
          return room === undefined || riderId === undefined || chosen === undefined
            ? undefined
            : {
                target: { riderId, rider: chosen.label },
                onReport: (seat: number, reason: RoomReportReason) => room.report(seat, reason),
              };
        })()}
        // #4591, the owner's ruling of 2026-12-20: the rider's own draft
        // strength, on a group ride in a room that drafts — and only there:
        // the session says whether it is the rider's to move.
        draftStrength={(() => {
          const room = roomRef.current;
          const strength = room?.draftStrength();
          return room === undefined || strength?.adjustable !== true ? undefined : (
            <DraftStrengthControl
              percent={strength.percent}
              onChange={(percent) => {
                room.setDraftStrength(percent);
              }}
            />
          );
        })()}
        paused={phase === 'paused'}
        // #1244: *Keep the plan*, only while an accepted re-plan waits for
        // the workout's next block. The controller's own `keepThePlan`.
        // #1324: with the move's sentence, shown above it.
        keepPlan={(() => {
          const waiting = props.trainer?.workoutPlanChange?.()?.waiting;
          return waiting === undefined
            ? undefined
            : {
                sentence: waiting.sentence,
                onKeep: () => {
                  props.trainer?.keepThePlan?.();
                },
              };
        })()}
        // #1329: *Switch re-plans off*, for as long as the running workout
        // has re-plans on. The controller's own `switchReplansOff`.
        onReplansOff={
          props.trainer?.workoutReplansOn?.() === true
            ? () => {
                props.trainer?.switchReplansOff?.();
                replansOffOwedRef.current = true;
              }
            : undefined
        }
        // #400: the mute and the volume, on the ride's own screen — SC 1.4.2.
        // Only for a rider who turned sounds on: there is nothing to mute
        // otherwise, and a control that does nothing is noise on a HUD. #3012:
        // its mute and volume are a Delivery round's game sounds' too. Shown
        // in a round with the ride's sounds off it does not fit the phone
        // layouts beside the throw control (`ride-delivery.browser.spec.ts`),
        // so that is left to the owner; the header's *Mute all sound* mutes
        // the game sounds there.
        sound={
          sound.enabled ? (
            <SoundControls
              preference={sound}
              onChange={(next) => {
                setSound(next);
                writeCuePreference(deviceStorage(), next);
                cuesRef.current?.set(next);
                // #3012: Mute sounds and the volume are the game sounds' too.
                effectsRef.current?.set(next);
                // Inside the press, so a context the platform suspended is
                // resumed here — `web-audio.ts` §"What happens when it is
                // suspended".
                cuesRef.current?.begin();
                effectsRef.current?.begin();
              }}
            />
          ) : undefined
        }
        // ⚠️ **The rider-visible evidence that #362 is fixed**, and the reason
        // it is on the screen rather than only in a test: `docs/validation/
        // 0002-android-shell-and-game.md` Part L asks somebody with a trainer in
        // front of them to check that the gradient tracks the road, and a step
        // whose expected result is invisible is the empty-cell problem that
        // issue is about. `asked` rather than "holding" — `gradient.ts`
        // §`GradientSessionState.asked` says why those are different claims.
        //
        // ⚠️ **It is a HUD prop rather than a `<p>` after this panel, and that
        // is #373.** In landscape it used to fall outside the viewport with
        // nothing to say it existed — so the one step Part L is built around
        // could not be performed in the orientation a handlebar-mounted phone
        // is most likely to be in. ⚠️ #373 moved it and did NOT thereby make
        // it visible: the panel it moved into ran off the bottom too (#419,
        // #422). `hud/fields.ts` §`TrainerLine` argues the placement and says
        // what did fix it; `browser/ride.browser.spec.ts` measures it.
        trainer={trainerReading(gradient) ?? holdLineOf(props.trainer?.workoutHold?.())}
        // #1307: the running workout as a picture, where the route plan is
        // on an ordinary ride. The Ride screen's own snapshot, read through
        // the port like the hold above; it draws and decides nothing.
        // #3153: or a capture's, held by its own trainer.
        workout={captureWorkoutGraph ?? props.trainer?.runningWorkout?.()}
        // #551: the side camera's one line and its Stop. A lost link on an
        // OPEN pairing is not here but in `notices` below — it is the
        // exception, and a steady "filming" in the notice slot would take a
        // phone's route panel for the whole ride, which is #437's defect. A
        // link that went and ENDED the pairing is terminal, so it is back
        // here (#577's review, finding 1): `ride/side-camera.ts`
        // §`sideCameraLostNotice`.
        sideCamera={sideCameraOnHud(sideCamera)}
        // #1992: a simulated ride says so on the stage, for every frame of it.
        // #3152: a capture shows the HUD a rider sees, so it carries no mark.
        simulated={
          simulated === undefined || simulated.capture !== undefined
            ? undefined
            : simulatedRideSentences(simulated)
        }
        // #1552, ADR 0054 D-3.6: the OpenStreetMap credit, for the WHOLE ride
        // whose world was given a corridor — from the moment it was, for the one
        // that gets it late (#4408, ADR 0116 D-4) — and never per frame,
        // because the notice is for the work, not for what is in view. Keyed
        // on the corridor this ride was given, never on "the realistic world
        // is chosen": a corridor is `ready` only with a covered tile
        // (`corridor-port.ts`), and a covered stretch shapes the world even
        // with no footprint in it (D-5.3: no procedural village there). A
        // procedural world owes nothing, and a credit there would be false.
        // Since #1549 the realistic world draws its mapped buildings from it.
        // ⚠️ Since #2293 (ADR 0064 D-5.3) a SECOND key: a ride on a built-in
        // circuit, in every world, the stylised one included, because the
        // road itself is the circuit's line drawn from OpenStreetMap. A ride
        // on the stylised world on the rider's own route still shows none.
        // ⚠️ Since #3106 a THIRD key: an open-world ride, in every world. Its
        // road, its side streets, its buildings and its plan view are all
        // drawn from OpenStreetMap, and until #3106 it showed no credit at all.
        // #2899, ADR 0087 D-8: and the terrain's, while an open-world road's
        // heights are read from the archive.
        attribution={cornerCredit(
          rideCorridor !== undefined || rideOnBuiltIn || rideRoad?.follower !== undefined
            ? OSM_ATTRIBUTION
            : undefined,
          rideRoad?.follower?.realHeights === true,
        )}
        // #2290: and the plan view draws that corridor as a street map around
        // the rider — on exactly the rides that carry the corridor's credit
        // (a stylised-world ride on a circuit carries the credit and draws no
        // map), from the corridor the ride was given, so it makes no request of
        // its own. #4408: the whole of a late one: it is a map, not scenery.
        // #3106: and on an open-world ride, the streets the ride holds round
        // the rider (`open-world/street-corridor.ts`): the ones the scene
        // draws and the junction prompt offers, so the rider can see the
        // network on the map too. Read from the blocks already held, so this
        // asks for nothing either; a new corridor when a block is read or let
        // go, which the map follows.
        corridor={rideRoad?.follower === undefined ? rideCorridor : rideRoad.follower.streets()}
        onPause={() => {
          // #2656: the ride's pause, not only the game's. The simulation stops
          // with the loop, and the recording with the controller's own
          // `pause()`, so *Moving* stops and no paused second's reading
          // reaches an average, the saved ride or an export.
          const trainer = props.trainer;
          if (phase === 'paused') {
            setPhase('riding');
            const pausedHere = recordingPausedHereRef.current;
            recordingPausedHereRef.current = undefined;
            if (pausedHere !== undefined) {
              resumeRecordingHere(pausedHere, (paused) => paused === true);
            }
            return;
          }
          setPhase('paused');
          // A pause that did not take is a recording that carries on, which
          // is what it did before #2656; the HUD's *Moving* shows it.
          const pausedHere = recordingWorkRef.current
            .then(() => trainer?.pauseRecording?.() ?? false)
            .catch(() => false);
          recordingPausedHereRef.current = pausedHere;
          recordingWorkRef.current = pausedHere;
        }}
        // #2349: *End ride* ASKS, and never ends the ride on one press.
        onEnd={askToEnd}
        endQuestion={
          endAsk === undefined ? undefined : (
            <EndRideQuestion
              className="oyl-end-ride oyl-end-ride--hud"
              step={endAsk}
              // #3336: opened by the finish line, so labelled as the finish.
              finished={endAtFinish}
              canSave={recordedUnder?.savable === true}
              // #2381: with nothing recorded, one step: *End ride* or
              // *Keep riding*, and no deletion to warn of.
              recorded={recordedUnder !== undefined}
              // Opened by a press — *End ride*, or back — every time but the
              // finish (#3336), which no press opened.
              focusOnOpen={!endAtFinish}
              // The HUD's ONE region says it (#445): @see askToEnd
              surface="hud"
              onSave={() => {
                endRide('save');
              }}
              onDiscard={() => {
                setEndAsk('discard');
                setAnnouncement(`${END_RIDE_TEXT.discardLabel} ${END_RIDE_TEXT.discardWarning}`);
              }}
              onConfirmDiscard={() => {
                endRide('discard');
              }}
              // #2381, round 3: its own answer, which never discards.
              onEnd={() => {
                endRide('end');
              }}
              onKeepRiding={keepRiding}
            />
          )
        }
        // #423: inside the HUD's own grid rather than after it, so a notice
        // gets a cell no panel can occupy. @see HudPanelProps.notices
        standingNotice={
          roadNotice === undefined
            ? undefined
            : {
                content: (
                  // ⚠️ Not `live` since #445: the HUD's one region says it, on
                  // the ride's first frame, in the announcer's order
                  // (@see roadNoticeRef). It is still here for a rider who
                  // can see it.
                  <StatusMessage tone="warning" label="The road is not reaching your trainer">
                    {roadNotice}
                  </StatusMessage>
                ),
                expanded: noticeOpen,
                onToggle: () => {
                  setNoticeChoice(noticeOpen ? 'closed' : 'open');
                },
              }
        }
        notices={[
          // #3404: the core of the ride failed, and the loop has stopped.
          // First, above the Trainer fault, which says a refused release.
          // Not `live`: the HUD's one region said it as it happened.
          rideStopped === undefined ? undefined : (
            <StatusMessage key="ride-stopped" tone="danger" label={RIDE_STOPPED_LABEL}>
              {rideStopped}
            </StatusMessage>
          ),
          gradient?.fault === undefined ? undefined : (
            // Not `live` since #445, for the road notice's reason above.
            <StatusMessage key="fault" tone="danger" label="Trainer">
              {gradient.fault}
            </StatusMessage>
          ),
          // #585: a running workout's stall rescue, and why. After the Trainer
          // fault and before the side camera, in `announce.ts`'s order
          // (`workout-fault` is rank 2). Not `live`: the HUD's one region says it.
          //
          // ⚠️ **On a phone it takes the route panel's cell for as long as the
          // rescue holds**, which is the trade #551 made for a lost side-camera
          // link, and for its reason: it is a thing happening to the machine
          // under the rider NOW, so it is not a notice to put away. It ends by
          // itself — the rescue clears on a whole window of steady cadence, or
          // the workout is ended — and the route panel comes back with it.
          // The road notice gives way to it meanwhile: see `roadNotice` above.
          //
          // ⚠️ #605: ONE sentence on the HUD — the rescue's own reason, which
          // is the safety half (why the trainer is not holding the target) —
          // and NO disclosure, unlike the Ride screen. Measured in the pinned
          // Chromium at 360×752, the smallest column layout: the whole
          // sentence left 20 px between the notice and the leaning rider's box
          // (2 px on the CI runner); the headline with *How the target comes
          // back* under it left 31, because a disclosure is a 44 px control;
          // and OPENED it ran 46 px into the rider. A HUD whose layout a
          // press can push onto the rider is the thing `ride.browser.spec.ts`
          // exists to refuse. The rest is not lost: the HUD's one region still
          // SAYS the whole sentence (`easedText`, above), and the Ride screen
          // shows it behind its disclosure. `ride-conditions.browser.spec.ts` §"#585"
          // publishes the margin. Kept (#1086): the mark is an attribute on
          // the notice itself, no wrapper, so it moves nothing.
          rescue === undefined ? undefined : (
            <StatusMessage key="workout-eased" tone="warning" label="Eased" kept>
              {workoutRescueHeadline(rescue)}
            </StatusMessage>
          ),
          // #551: the side camera's link lost, in the notice slot the HUD
          // gives an exception. Not `live`: the HUD's one region says it.
          //
          // ⚠️ **After the Trainer fault, in `announce.ts`'s order** (#577's
          // review, finding 3): a trainer that stopped taking the road is a
          // safety fault and `trainer-lost` outranks `side-camera-lost` there,
          // so the one a rider reads first is the one they would hear first.
          //
          // ⚠️ **Only while the pairing is open** (finding 1) — see
          // `ride/side-camera.ts` §`sideCameraLostNotice`.
          sideCameraLostNotice(sideCamera.state) ? (
            <StatusMessage key="side-camera" tone="warning" label={SIDE_CAMERA_LABEL}>
              {SIDE_CAMERA_ON_RIDE_TEXT.lost}
            </StatusMessage>
          ) : undefined,
          // #782: the room lost, gone or refused, in words — never a silent
          // freeze. After the side camera, in `announce.ts`'s order.
          // #1360's review (N1): and, in the same place, a recording paused
          // under the ride in the room — said, never resumed for the rider.
          // #2656: not while the HUD's own *Pause* holds the ride, whose
          // *Resume* is in view and resumes the recording it paused.
          roomRideNotice(roomRef.current?.status(), recordingPaused && phase !== 'paused') ===
          undefined ? undefined : (
            <StatusMessage key="room" tone="warning" label={ROOM_NOTICE_LABEL}>
              {roomRideNotice(roomRef.current?.status(), recordingPaused && phase !== 'paused')}
            </StatusMessage>
          ),
          // #3621, the owner's ruling of 2026-12-03: a group ride standing
          // still under a pause the rider made on the Ride screen, said, with
          // the control that resumes it. Not `live`: the HUD's one region
          // said it as it appeared.
          groupPausedNotice ? (
            <div key="group-paused" className="oyl-hud__race">
              <StatusMessage tone="warning" label={GROUP_RIDE_PAUSED_TEXT.label}>
                {GROUP_RIDE_PAUSED_TEXT.sentence}
              </StatusMessage>
              <div className="oyl-hud__race-actions">
                <Button
                  size="ride"
                  onClick={() => {
                    resumeRecordingHere(recordingWorkRef.current);
                  }}
                >
                  {GROUP_RIDE_PAUSED_TEXT.resume}
                </Button>
              </div>
            </div>
          ) : undefined,
          // #785: a race held on its line, counting down, or over — the room's
          // word; the standings are a panel of their own (#1347), and nothing
          // here orders anybody. *Start the race* is offered to the rider who made the
          // room and to nobody else (the owner's ruling of 2026-09-30; the
          // instance refuses anybody else's start too), whose notice says who
          // will; and it says what came of the press.
          raceWords === undefined ? undefined : (
            <div key="race" className="oyl-hud__race">
              <StatusMessage tone="info" label={RACE_NOTICE_LABEL}>
                {raceWords}
                {starting === 'refused'
                  ? ' The race could not be started from here: it may have been started already.'
                  : starting === 'unconfirmed'
                    ? ` The race was not started. ${ACCOUNT_UNCONFIRMED_TEXT}`
                    : ''}
              </StatusMessage>
              {/* #875: the room's voice link, while the race waits on its line, is a
                  button beside *Start the race*, the two on a row of their own
                  (`theme.css` §"A RACE'S VOICE BUTTON, ON ITS LINE"). Without it
                  the race's notice is exactly what it was. */}
              {voiceLink?.place === 'race' ? (
                <div className="oyl-hud__race-actions">
                  {startRace}
                  <VoiceButton invite={voiceLink.invite} />
                </div>
              ) : (
                startRace
              )}
            </div>
          ),
          // #875: the room's Discord voice link, only after the room let the
          // rider in (its welcome), while a race holds them on the line and
          // for a standing notice's span of ride (`room-voice.ts`). Not
          // `live`: a link to press, not a fault to hear. It says it opens
          // Discord; `target="_blank"` hands it to the system in the shell.
          voiceLink?.place === 'notice' ? (
            <VoiceNotice key="voice" invite={voiceLink.invite} />
          ) : undefined,
          // #2381: the press of *Ride* could not start this ride's recording
          // — said, with the controller's reason where it gave one, rather
          // than left to a dashed *Moving*. Before #647's, in `announce.ts`'s
          // order (`not-recording` is rank 5a⁗). Not `live`: the HUD's one
          // region says it, once. For STANDING_NOTICE_SECONDS of ride, the
          // world notice's rule, so on a phone it gives the route panel's
          // cell back (#437); and, since round 3, what it gives way to and
          // what gives way to it: @see notRecordedShown.
          // `ride-notices.browser.spec.ts` §"#2381" measures it at every
          // overlay viewport, over no ride control, in its tallest stack.
          // #2401: its class is what the totals' give-way on a 4:3 tablet is
          // keyed on (`theme.css` §"#2381").
          !notRecordedShown || notRecorded === undefined ? undefined : (
            <StatusMessage
              key="not-recorded"
              tone="warning"
              label={RIDE_NOT_RECORDED_TEXT.label}
              className="oyl-hud__not-recorded"
            >
              {RIDE_NOT_RECORDED_TEXT[notRecorded]}
            </StatusMessage>
          ),
          // #647: the ride being recorded may stop if the screen goes off.
          // After the side camera, in `announce.ts`'s order (`screen-off-risk`
          // is rank 5b). Not `live`: the HUD's one region says it.
          //
          // ⚠️ **A safety sentence, so it is never put away** — no disclosure
          // and no *Trainer notice* toggle (the owner's ruling on #654's
          // re-review). On a phone it therefore takes the route panel's cell
          // for as long as it stands, the trade #551 and #585 made, and for
          // their reason: it stops being true the moment the service comes up
          // (`ride/controller.ts` §`askAgainIfRefused`), and a rider who lost
          // the elevation strip for that has not lost a ride.
          // `ride-notices.browser.spec.ts` §"#647" measures it at every overlay
          // viewport, with and without the road notice beside it. Kept
          // (#1086), by an attribute on the notice and no wrapper.
          mayStop ? (
            <StatusMessage key="keep-alive" tone="warning" label={KEEP_SCREEN_ON_LABEL} kept>
              {RIDE_MAY_STOP_WITH_SCREEN_OFF}
            </StatusMessage>
          ) : undefined,
          // #2899, ADR 0087 D-7: an open-world road whose heights are not
          // known here is drawn level and sends the trainer 0 %, and says so.
          // Not `live`: the HUD's one region speaks.
          heightsUnknown ? (
            <StatusMessage key="heights" tone="warning" label={HEIGHTS_UNAVAILABLE_NOTICE.label}>
              {HEIGHTS_UNAVAILABLE_NOTICE.text}
            </StatusMessage>
          ) : undefined,
          // #5060, ADR 0124 D-4: the map host refuses, on the world notice's
          // rule below. Not `live`: the HUD's one region said it.
          mapNoticeShown ? (
            <StatusMessage key="map-host" tone="info" label={MAP_NOTICE_LABEL}>
              {RIDE_MAP_NOTICE_TEXT}
            </StatusMessage>
          ) : undefined,
          // #475, ADR 0026 D-7's "and says so". For STANDING_NOTICE_SECONDS of
          // ride from when it was first shown, on the ride's clock, and then
          // out of the way: it is a fact about the picture rather than a thing
          // to act on, and on a phone a notice costs the route panel's cell
          // (#437). Not `live`: the world is `aria-hidden` above, so what it
          // looks like is not a thing the HUD's one region speaks about.
          worldNotice === undefined ||
          (state?.elapsed ?? 0) - worldNotice.from >= STANDING_NOTICE_SECONDS ? undefined : (
            <StatusMessage key="world" tone="info" label="Standard world">
              {worldNotice.text}
            </StatusMessage>
          ),
          // #3404: the modes a fault ended, on the world notice's rule. Not
          // `live`: the HUD's one region said it as it happened.
          modeEnded === undefined ||
          (state?.elapsed ?? 0) - modeEnded.from >= STANDING_NOTICE_SECONDS ? undefined : (
            <StatusMessage key="mode-ended" tone="warning" label={MODE_ENDED_LABEL}>
              {modeEnded.text}
            </StatusMessage>
          ),
          // #2710: a solo race's AI bots, in the race notice's word, for
          // STANDING_NOTICE_SECONDS of ride: @see aiBotsNotice. Not `live`:
          // the standings carry the same line for a screen reader on request,
          // as ADR 0051 D-7 has them.
          aiBotsNotice === undefined ||
          (state?.elapsed ?? 0) - aiBotsNotice.from >= STANDING_NOTICE_SECONDS ? undefined : (
            <StatusMessage key="ai-bots" tone="info" label={RACE_NOTICE_LABEL}>
              {aiBotsNotice.text}
            </StatusMessage>
          ),
          // #4004: the AI pacer off for the rest of the ride, on the same rule.
          aiPacerNotice === undefined ||
          (state?.elapsed ?? 0) - aiPacerNotice.from >= STANDING_NOTICE_SECONDS ? undefined : (
            <StatusMessage key="ai-pacer" tone="info" label={AI_PACER_NOTICE_LABEL}>
              {aiPacerNotice.text}
            </StatusMessage>
          ),
          // #1818: a Delivery round asked for, and none ridden. The world
          // notice's rule — STANDING_NOTICE_SECONDS of ride and then out of
          // the way, and not `live`: the HUD's one region says it
          // (`hud/delivery-announce.ts` §`oweNoRound`, with announcements on).
          noRound === undefined ||
          (state?.elapsed ?? 0) - noRound.from >= STANDING_NOTICE_SECONDS ? undefined : (
            <StatusMessage key="no-round" tone="info" label={NO_ROUND_LABEL}>
              {noRound.text}
            </StatusMessage>
          ),
          // #2392, the owner's ruling of 2026-11-09: the round waiting for the
          // town, from the press until it begins — not on a clock, because the
          // wait is up to the arrival window. Not `live`, for #1818's reason:
          // the HUD's one region says it once (`oweNoRound`, announcements on).
          townLoading ? (
            <StatusMessage key="town-loading" tone="info" label={NO_ROUND_LABEL}>
              {TOWN_LOADING_TEXT}
            </StatusMessage>
          ) : undefined,
          // #2712, ADR 0072 D-4: the AI pacer's line of feedback, screened on
          // the instance and again on this device, for MODEL_PACER_SAY_SHOWN_S
          // of ride and then gone. Not `live`: the HUD's one region says it,
          // with announcements on (`announce.ts` rank 5i).
          pacerSay === undefined ? undefined : (
            <StatusMessage
              key="pacer-say"
              tone="info"
              label={PACER_SAY_LABEL}
              // #2760's review, the owner's 2026-11-17: "it can be hard to
              // see". Larger than the other notices (`theme.css`
              // §`.oyl-hud__pacer-say`).
              className={PACER_SAY_CLASS}
            >
              {pacerSay}
            </StatusMessage>
          ),
          // #3305, ADR 0101 D-5: the group ride's cue, one sentence written in
          // this repository, for GROUP_RIDE_CUE_SHOWN_SECONDS of the group's
          // clock and then gone. Drawn as the pacer's line is, which a ride
          // with a group never has. Not `live`: the HUD's one region says it,
          // with announcements on (`announce.ts` rank 5d′).
          groupCueNotice(groupCue),
        ]}
        // #1312: the lap that has just ended — its time and averages, and how
        // it compares, in words (`hud/lap-text.ts`). For LAP_NOTICE_SECONDS of
        // ride and then out of the way, the world notice's rule: on a phone a
        // notice costs the route panel's cell (#437). Not `live`: the HUD's
        // one region says it, once (`announce.ts` rank 5e). A prop of its own
        // rather than one more of `notices`, because the HUD shows it only
        // when the cell is otherwise empty. @see HudPanelProps.lapNotice
        // #2388: a light ride notice, for RIDE_NOTICE_SECONDS of ride; the HUD
        // shows it only in an otherwise empty notice cell and never under
        // *Lock*, which it tells this view of. @see HudPanelProps.rideNotice
        rideNotice={
          rideNotice === undefined ||
          !rideNoticeOn(rideNotice.from, state?.elapsed ?? 0) ? undefined : (
            <StatusMessage tone="info" label={rideNotice.notice.label} live={rideNotice.status}>
              {rideNotice.notice.text}
            </StatusMessage>
          )
        }
        onTouchLock={(locked) => {
          touchLockedRef.current = locked;
        }}
        lapNotice={
          lapNotice === undefined ||
          (state?.elapsed ?? 0) - lapNotice.from >= LAP_NOTICE_SECONDS ? undefined : (
            <StatusMessage tone="info" label={lapNotice.summary.label} live={lapNotice.status}>
              {lapNotice.summary.text}
            </StatusMessage>
          )
        }
      />
    </section>
  );
}

/** The label of the AI pacer's line on the HUD — #2712. */
const PACER_SAY_LABEL = 'Your pacer';
/** The class that sets the AI pacer's line larger than a notice — #2760's review. */
const PACER_SAY_CLASS = 'oyl-hud__pacer-say';

/**
 * #3153: make a capture's scripted press ({@link CaptureCue}): whether the
 * ride took it, or `undefined` while a throw waits for its aim. A throw is
 * aimed as a rider aims (`delivery/throw.ts`, "The flight"): the parcel is
 * thrown from where the rider is drawn and carries their `speed` forward while
 * it covers the step's depth sideways, so it goes once it would land within
 * the catch radius of the next house's step — and a script written in seconds
 * throws where the seed put the houses. An item is used once one is held; one
 * asked of no race is not taken.
 */
function captureCueTaken(
  cue: CaptureCue,
  delivery: DeliveryRide | undefined,
  race: LapRaceRide | undefined,
  speed: number,
  press: {
    readonly throwParcel: () => boolean;
    readonly useItem: () => void;
    readonly turn: (press: WayPress) => boolean | undefined;
  },
): boolean | undefined {
  // #3154: a turn waits for the next junction's prompt, and is not taken where its way is not offered.
  if (cue.kind === 'turn') return press.turn(cue.press);
  if (cue.kind === 'item') {
    if (race === undefined) return false;
    // As a rider does: an item is used once one is held, from a pick-up.
    if (riderEntry(race.race, LAP_RACE_RIDER_ID).held === null) return undefined;
    press.useItem();
    return true;
  }
  if (delivery === undefined) return undefined;
  let house: DeliveryRide['throwTargets'][number] | undefined;
  for (const target of delivery.throwTargets) {
    if (delivery.round.houses[target.position] !== 'expecting') continue;
    if (target.along + delivery.throwWindow.afterMetres < delivery.along) continue;
    if (house === undefined || target.along < house.along) house = target;
  }
  if (house === undefined) return undefined;
  const across = CARRIAGEWAY_HALF_WIDTH_METRES + house.clear;
  const lands = delivery.along + speed * (across / PARCEL_THROW_SPEED_METRES_PER_SECOND);
  if (lands < house.along - TARGET_CATCH_RADIUS_METRES) return undefined;
  return press.throwParcel() ? true : undefined;
}

/** The simulation's start for a simulated ride, or nothing: the start line. */
function startOf(
  simulated: SimulatedRider | undefined,
  totalMetres: number,
): { readonly startMetres?: number } {
  const startMetres =
    simulated === undefined ? undefined : simulatedStartMetres(simulated, totalMetres);
  return startMetres === undefined ? {} : { startMetres };
}

/**
 * The side camera as the HUD's actions panel shows it — #551: the line, or
 * nothing while the link is lost on an open pairing (the notice slot has it
 * then; a pairing the lost link ENDED is a line here again), and *Stop
 * side camera* while there is something to stop. `undefined` with no pairing.
 */
/**
 * What the chooser says about the ride being saved — #1221, #2381. @see RecordingOffer
 *
 * `undefined` with no trainer port, which only a test or harness renders:
 * production always hands one over (`main.tsx` §`buildGameTrainerPort`), even
 * with no ride controller. A ride is recorded exactly when the recorder has a
 * moving time to give (`GameTrainerPort.rideMovingSeconds`: recording or
 * paused), which is the figure the HUD's *Moving* shows; and since #2381 the
 * press of *Ride* starts one wherever the port can (`begin`).
 */
function recordingOfferOf(
  trainer: GameTrainerPort | undefined,
  movingSeconds: number | undefined,
): RecordingOffer | undefined {
  if (trainer === undefined) {
    return undefined;
  }
  return {
    recorded: movingSeconds !== undefined,
    records: trainer.recordGameRide !== undefined,
  };
}

function sideCameraOnHud(
  sideCamera: SideCameraOnRideState,
): { readonly line: string | undefined; readonly onStop: (() => void) | undefined } | undefined {
  const line = sideCameraOnRide(sideCamera.state);
  if (line === undefined) {
    return undefined;
  }
  return {
    // The open-pairing lost link is the notice's; `lost-ended` is a line.
    line: line === 'lost' ? undefined : sideCameraLine(line),
    onStop: sideCameraStoppable(sideCamera.state) ? sideCamera.stop : undefined,
  };
}

/** A workout's stall rescue as the HUD says it, or nothing — #585. */
function easedText(rescue: WorkoutRescue | undefined): string | undefined {
  return rescue === undefined ? undefined : workoutRescueText(rescue, 'game');
}

/**
 * The gradient session as the HUD's trainer row, or nothing at all.
 *
 * ⚠️ **A fault suppresses it rather than colouring it.** A fault is a thing to
 * act on and gets a `StatusMessage` of its own above; a stale "simulating
 * −3.4%" beside it would be describing a write that did not happen. Absent
 * rather than a nought, on `fields.ts` §`NO_READING`'s precedent.
 */
/**
 * A running workout's heart-rate hold as the HUD's trainer line — #1240. A
 * workout owns the trainer, so the game is not simulating and the line's place
 * is free; the short line goes there, and the HUD's region says the sentence.
 */
function holdLineOf(hold: WorkoutHold | undefined): TrainerLine | undefined {
  return hold === undefined ? undefined : { hold: holdHudLine(hold) };
}

function trainerReading(gradient: GradientSessionState | undefined): TrainerLine | undefined {
  if (gradient === undefined || gradient.fault !== undefined || gradient.asked === undefined) {
    return undefined;
  }
  return { gradePercent: gradient.asked, writes: gradient.writes };
}

/**
 * The gap to everyone the rider is racing — the bot, the ghost, or both.
 *
 * ⚠️ **Both, when the rider asked for both, and #253's second half is that this
 * used to return only the bot's.** The two choices are independent on the route
 * picker, so the path is reachable and a rider taking it was shown the pacer's
 * number under the pacer's label and nothing at all about the attempt they had
 * chosen to race.
 *
 * ⚠️ **Built from the ride state and nothing else**, through `pacer/gap.ts`'s
 * two unwrapped odometers — which is #237's fourth criterion, and the reason a
 * bot a full lap ahead reads as a lap ahead rather than as level with you.
 * `gapAgainst` assembles the input from the same `GameState` the markers are
 * placed from, so the number in the HUD and the shape on the road cannot
 * disagree; `scene.ts` §`nearestPoint` is the other half of that promise and
 * says why the wrap belongs there and not here.
 *
 * The ghost's distance is read at **this point in the race**, through the same
 * {@link ghostClock} `scene.ts` places its marker with — a ghost is raced rather
 * than replayed beside you, so "where is it now" is a question about the clock,
 * and #254 is what happens when the HUD and the road answer it differently.
 * That clock is the ride's *ridden* seconds and never its wall clock;
 * `simulation.ts` §`ghostClock` states the rule and why.
 *
 * ⚠️ **And once the race against it is settled, the gap stops being the thing
 * to show** — #259. `outcome` arrives already decided, from `ghost-outcome.ts`,
 * which is where the reason it cannot be re-derived here is written down.
 */
function chasedGaps(
  state: GameState,
  ghost: GhostTrack | undefined,
  outcome: GhostOutcome | undefined,
  rider?: string,
  drafted = false,
): readonly ChasedGap[] {
  const found: ChasedGap[] = [];
  const bot = state.bot;
  if (bot !== undefined) {
    found.push({ to: 'bot', gap: pacerGap(gapAgainst(state, bot.state.distance)) });
  }
  if (ghost !== undefined) {
    const at = ghostDistanceAt(ghost, ghostClock(state));
    found.push({
      to: 'ghost',
      // #331: another rider's ghost is labelled with their name, never "Your best".
      ...(rider === undefined ? {} : { who: rider }),
      gap: pacerGap(gapAgainst(state, at)),
      // Present only once the race against the attempt is settled, which is
      // what turns the field from a gap into a result — `hud/fields.ts`
      // §`ChasedGap.outcome`.
      ...(outcome === undefined ? {} : { outcome }),
      // #2425: and whether that settled attempt was ridden in a draft.
      ...(outcome !== undefined && drafted ? { drafted } : {}),
    });
  }
  return found;
}

/**
 * The solo draft a ride is handed — #2425, ADR 0066 D-1 — or nothing: with
 * the switch off (`on` false), and with neither a pacer, the rider's own
 * ghost nor a lap race (`raced`, ADR 0067 D-3.7) to give one. The ghost enters as its own `ghostDistanceAt`, a
 * replay at the ride's racing clock and never a re-simulation (D-1.1).
 */
function soloDraftOf(
  on: boolean,
  pacer: boolean,
  ownGhost: GhostTrack | undefined,
  raced: boolean,
): { readonly soloDraft?: SoloDraftSources } {
  if (!on) return {};
  // A lap race: its `k` comes from the race (ADR 0067 D-3.7), never a ghost's.
  if (raced) return { soloDraft: { raced: true } };
  if (!pacer && ownGhost === undefined) return {};
  return {
    soloDraft:
      ownGhost === undefined
        ? {}
        : { ghostAt: (ridden: Seconds) => ghostDistanceAt(ownGhost, ridden) },
  };
}
