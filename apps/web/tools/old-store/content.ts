// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a rider's device holds, written and read through the app's own code.
 *
 * ⚠️ **Two versions of the app run this file.** `make.sh` copies it into a
 * checkout of a release's tag, where {@link fillDevice} writes with that
 * release's code and {@link readStore} and {@link readSettings} say what it read
 * back; the test then reads with today's. So it may import only what both have.
 *
 * What it must fill is not left to the reader: `fields.ts` lists every field of
 * {@link readStore}'s answer from the release's own types, and the test names each
 * one the device has no value for.
 *
 * The rides, places and names are made up: `@onyourleft/store/testing`'s.
 */

import {
  beatsPerMinute,
  degreesBearing,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  kilocalories,
  kilograms,
  metres,
  metresPerSecond,
  revolutionsPerMinute,
  seconds,
  thresholdShare,
  unixSeconds,
  watts,
  type ReplanRecord,
  type WorkoutBlock,
} from '@onyourleft/domain';
import { deviceId } from '@onyourleft/sensors';
import {
  signingKeyFor,
  type ActivityStore,
  type AthleteId,
  type NewActivity,
  type RideFacts,
  type RoomRaceFact,
  type StreamChannel,
  type WorkoutBlockFact,
} from '@onyourleft/store';
import {
  chunksOf,
  effortFor,
  FIXTURE_EPOCH,
  lapFor,
  recordingFor,
  resetFixtureIds,
  rideFor,
  routeFor,
  rideWriteUpFor,
  seedEveryTable,
  segmentFor,
  sideCameraReportFor,
  signedRecordFor,
  streamSetFor,
  workoutFor,
  type StoreHarness,
} from '@onyourleft/store/testing';

import { readAnalysisEndpoint, writeAnalysisEndpoint } from '../../src/camera/analysis-endpoint';
import {
  readSideAnalyserOnComputer,
  writeSideAnalyserOnComputer,
} from '../../src/camera/side-analyser';
import { readAdvancedOpen, writeAdvancedOpen } from '../../src/design/advanced-preference';
import { readThemeChoice, writeThemeChoice } from '../../src/design/theme-selection';
import {
  readAudioMix,
  writeAudioBus,
  writeMasterMuted,
  type AudioMix,
} from '../../src/game/audio-mix';
import { readCuePreference, writeCuePreference } from '../../src/game/cue-preference';
import { readDeliveryAssist, writeDeliveryAssist } from '../../src/game/delivery/assist-preference';
import {
  readDeliveryProgress,
  writeDeliveryProgress,
} from '../../src/game/delivery/delivery-progress';
import { readLevelProgress, writeLevelProgress } from '../../src/game/delivery/level-progress';
import { readDraftReadingChoice, writeDraftReadingChoice } from '../../src/game/draft-preference';
import { readGroupRideKept, writeGroupRideKept } from '../../src/game/group-ride/choice';
import { readHolidayDecorations, writeHolidayDecorations } from '../../src/game/holiday-preference';
import {
  readAnnouncementPreference,
  writeAnnouncementPreference,
} from '../../src/game/hud/announce-preference';
import { readHudLayout, writeHudLayout } from '../../src/game/hud/hud-layout-preference';
import { readRideChrome, writeRideChrome } from '../../src/game/hud/ride-chrome-preference';
import { readLapRaceAssist, writeLapRaceAssist } from '../../src/game/lap-race/assist-preference';
import { readRideSkyChoice, writeRideSkyChoice } from '../../src/game/ride-sky';
import { readRiderDraftChoice, writeRiderDraftChoice } from '../../src/game/rider-draft-preference';
import { readSoloDraftChoice, writeSoloDraftChoice } from '../../src/game/solo-draft-preference';
import {
  readRealisticWorldChoice,
  writeRealisticWorldChoice,
} from '../../src/game/world-preference';
import { readInstanceAccount, writeInstanceAccount } from '../../src/instance/sign-in';
import { ensureLocalAthlete, LOCAL_ATHLETE } from '../../src/local-athlete';
import { readMapTilesChoice, writeMapTilesChoice } from '../../src/map/tiles-preference';
import { readRideReadings, writeRideReadings } from '../../src/ride/reading-choice';
import { createRememberedSensors } from '../../src/ride/remembered-sensors';
import { createTrainerTargetMemory } from '../../src/ride/trainer-target-memory';
import { addWaypoint, emptyDraft } from '../../src/routing/draft';
import { browserDraftStorage } from '../../src/routing/draft-storage';
import {
  readMenuSoundPreference,
  writeMenuSoundPreference,
} from '../../src/shell/menu-sound-preference';
import { deviceBluetoothAsk } from '../../src/support/bluetooth-ask';
import { markChangedBySync, marksChangedBySync } from '../../src/workouts/changed-by-sync';

const AT = unixSeconds(FIXTURE_EPOCH + 300_000);
const TRAINER = deviceId('00:00:5E:00:53:01');
const INDOOR: readonly StreamChannel[] = ['power', 'heartRate', 'cadence', 'speed'];

const CADENCE = { low: revolutionsPerMinute(85), high: revolutionsPerMinute(95) };

/** One block of every kind, with everything it can say. */
const BLOCKS: readonly WorkoutBlock[] = [
  {
    kind: 'steady',
    seconds: seconds(300),
    target: thresholdShare(0.62),
    label: 'Easy',
    cadence: CADENCE,
  },
  {
    kind: 'ramp',
    seconds: seconds(240),
    from: thresholdShare(0.6),
    to: thresholdShare(0.95),
    label: 'Build',
    cadence: CADENCE,
  },
  {
    kind: 'intervals',
    repeats: 3,
    hardSeconds: seconds(90),
    hardTarget: thresholdShare(1.12),
    easySeconds: seconds(60),
    easyTarget: thresholdShare(0.48),
    label: 'Over and under',
    hardCadence: CADENCE,
    easyCadence: { low: revolutionsPerMinute(75), high: revolutionsPerMinute(84) },
  },
  {
    kind: 'heart-rate-hold',
    seconds: seconds(600),
    range: { low: beatsPerMinute(132), high: beatsPerMinute(141) },
    startShare: thresholdShare(0.65),
    ceilingShare: thresholdShare(0.8),
    label: 'Hold',
  },
  { kind: 'free-ride', seconds: seconds(180), label: 'Spin down' },
];

const REPLANS: readonly ReplanRecord[] = [
  {
    decision: 'accepted',
    move: { kind: 'extend-block', block: 1, minutes: 2 },
    reason: 'heart-rate-low',
    revision: 1,
    at: seconds(200),
    reasonNotShown: true,
  },
  {
    decision: 'accepted',
    move: { kind: 'scale-remaining-intervals', percent: -5 },
    reason: 'cadence-falling',
    revision: 2,
    at: seconds(500),
  },
  {
    decision: 'refused',
    rule: 'P4',
    move: { kind: 'move-hold-range', block: 3, bpm: 3 },
    reason: 'heart-rate-high',
    at: seconds(700),
  },
  {
    decision: 'refused',
    rule: 'P2',
    move: { kind: 'swap-next-block', workoutId: 'workout-1', blockIndex: 1 },
    reason: 'effort-check-in',
    at: seconds(800),
  },
  { decision: 'not-applied', why: 'paused', revision: 3, at: seconds(900) },
];

const RACES: readonly RoomRaceFact[] = [
  { roomId: 'made-up-room', place: 2, finishers: 5 },
  {
    roomId: 'another-made-up-room',
    place: null,
    finishers: null,
    crossedTheLine: true,
    placeAcross: 1,
    across: 3,
  },
];

/** Each block of {@link BLOCKS} as it was ridden, one of them eased and one skipped. */
function riddenBlocks(startedAt: number): WorkoutBlockFact[] {
  return BLOCKS.map((block, index) =>
    index === BLOCKS.length - 1
      ? { outcome: 'skipped', block }
      : {
          outcome: index === 1 ? 'cut-short' : 'ridden',
          block,
          ...(index === 1 ? { eased: true as const, startOffset: seconds(12) } : {}),
          startedAt: unixSeconds(startedAt + index * 300),
          elapsedTime: seconds(290),
          movingTime: seconds(280),
          averagePower: watts(181 + index),
          maxPower: watts(402 + index),
          averageHeartRate: beatsPerMinute(139 + index),
          maxHeartRate: beatsPerMinute(161 + index),
          averageCadence: revolutionsPerMinute(87 + index),
        },
  );
}

/** Every fact the store keeps about how a ride was ridden. No one ride is all of these. */
function everyRideFact(startedAt: number): RideFacts {
  return {
    ascent: metres(412),
    bestPower: [{ duration: seconds(60), power: watts(318) }],
    workoutFinished: true,
    ghostRaced: true,
    replans: REPLANS,
    replansDropped: 2,
    races: RACES,
    workoutBlocks: riddenBlocks(startedAt),
    workoutThreshold: watts(231),
    drafted: true,
    draftSpans: [{ from: unixSeconds(startedAt + 60), to: unixSeconds(startedAt + 240) }],
    draftStrength: { minimumPercent: 40, maximumPercent: 90 },
    openWorld: true,
    lapRaces: [
      {
        version: 7,
        seed: 41,
        log: [
          {
            askedAtMs: 4_000,
            arrivedAtMs: 4_600,
            outcome: 'decision',
            moves: [{ bot: 1, move: 'attack', target: 'rider', effort: 'threshold' }],
            bot: 1,
            rank: 2,
            cues: ['climb-soon', 'fresh'],
            menu: [{ move: 'follow', target: 2 }, { move: 'recover' }],
            why: 'my-terrain',
          },
          { askedAtMs: 9_000, arrivedAtMs: 17_500, outcome: 'failed', reason: 'no-answer' },
        ],
        bots: [{ style: 'climber', personality: 'defensive', skill: 'canny' }],
        rode: [{ atMs: 4_650, bot: 1, move: 'attack', by: 'model' }],
        rider: {
          effortDistances: [0, 0.4, 0.9],
          wattsPerKilogram: [2.9, null, 3.4],
          lanes: [1, 1, 2],
          uses: [2],
        },
      },
    ],
    pacerModel: {
      version: 3,
      decisions: [
        {
          askedAtS: 20,
          arrivedAtS: 21.5,
          outcome: 'applied',
          plan: 'rolling',
          intent: 'lift',
          by: 0.05,
          startFrom: 0.8,
          reason: 'rider-ahead',
          place: 'ahead',
          gapS: 3.5,
          line: 'shown',
        },
        { askedAtS: 60, arrivedAtS: 61, outcome: 'applied', plan: 'climber', intent: 'hold' },
        { askedAtS: 90, arrivedAtS: null, outcome: 'late' },
      ],
      pacerWPerKg: 2.6,
      startedAt: unixSeconds(startedAt + 5),
      routeId: 'made-up-course',
      position: 'hoods',
      wind: { speedMetresPerSecond: metresPerSecond(3.5), fromBearing: degreesBearing(220) },
    },
    groupRide: {
      version: 2,
      kind: 'soft-drop',
      seed: 77,
      startedAt: startedAt + 5,
      ridden: 1_800,
      riddenDistance: 15_250,
      targetSpeed: 8.6,
      bots: 4,
      log: [
        { at: 0, phase: 'forming', role: 'in-line', groupSpeed: 0 },
        { at: 95, phase: 'steady', role: 'on-front', groupSpeed: 8.4 },
      ],
      logCut: true,
      presses: [
        { at: 100, press: 'pull-off' },
        { at: 130, press: 'faster', targetSpeed: 8.9, takenAt: 131 },
        { at: 160, press: 'pull-length', seconds: 45 },
      ],
      walkthrough: true,
      riderPullSeconds: 45,
      corrections: [{ at: 120, kind: 'surging', quiet: true }],
      level: 'learn',
      fadedAt: 900,
    },
    thresholdTest: {
      test: 'twenty-minute',
      firstBlock: 1,
      thresholdWatts: 236,
      against: 'own',
    },
  };
}

/** A ride with every figure the store keeps, and a file it came from. */
function wholeRide(name: string, seed: string): NewActivity {
  const ride = rideFor(LOCAL_ATHLETE, { name });
  return {
    ...ride,
    visibility: 'public',
    hasPosition: true,
    averagePower: watts(187),
    calories: { energy: kilocalories(642), basis: 'heart-rate' },
    effortWeightedPower: watts(204),
    effortWeightedHeartRate: beatsPerMinute(148),
    loadCoveredTime: seconds(3_300),
    originalFile: { key: `original-files/${seed}`, sha256: seed.repeat(64) },
    mayBeRaced: true,
    rideFacts: everyRideFact(ride.startedAt),
  };
}

/** Fills the device with something in every table and a choice under every setting. */
export async function fillDevice(harness: StoreHarness, storage: Storage): Promise<void> {
  resetFixtureIds();
  await harness.write(async (store) => ensureLocalAthlete(store, unixSeconds(FIXTURE_EPOCH)));
  await seedEveryTable(harness, LOCAL_ATHLETE);

  await harness.write(async (store) => {
    await store.setAthleteUnits(LOCAL_ATHLETE, 'imperial');
    await store.setAthleteKitColour(LOCAL_ATHLETE, 'purple');
    await store.setAthleteRider(LOCAL_ATHLETE, 'female');
    await store.setAthleteMass(LOCAL_ATHLETE, kilograms(64.5));
    await store.setAthleteBirthYear(LOCAL_ATHLETE, 1984);
    await store.setAthleteMaskedWords(LOCAL_ATHLETE, ['Quillfeather', 'Marrowby']);
    await store.setAthleteThresholds(LOCAL_ATHLETE, {
      thresholdPower: watts(231),
      thresholdHeartRate: beatsPerMinute(167),
      setBy: { how: 'ramp-test', at: AT },
    });
    // No screen sets this one alone.
    const rider = await store.getAthlete(LOCAL_ATHLETE);
    if (rider !== undefined) await store.putAthlete({ ...rider, calorieSex: 'female' });

    // An indoor ride with no track, two laps and a strap that dropped out.
    const indoor = rideFor(LOCAL_ATHLETE, { name: 'Evening intervals' });
    await store.putFinishedRide({
      activity: indoor,
      streams: streamSetFor(indoor, {
        sampleCount: 90,
        channels: INDOOR,
        gaps: [{ channel: 'heartRate', from: 20, count: 15 }],
      }),
      laps: [lapFor(indoor, 1), lapFor(indoor, 2)],
    });
    await store.setActivityRideFacts(LOCAL_ATHLETE, indoor.id, {
      ascent: metres(412),
      bestPower: [{ duration: seconds(60), power: watts(318) }],
      workoutFinished: true,
    });

    // A route with its heights' source and a best lap, and a segment with a climb.
    const loop = routeFor(LOCAL_ATHLETE, { name: 'Round the reservoir' });
    await store.putRoute({
      ...loop,
      elevation: {
        dataset: 'made-up-heights',
        resolution: metres(30),
        interval: metres(20),
        missing: metres(40),
      },
    });
    await store.recordBestLap(LOCAL_ATHLETE, loop.id, seconds(187));
    await store.putRoute(routeFor(LOCAL_ATHLETE, { loop: false, name: 'Out to the mill' }));
    const climb = segmentFor(LOCAL_ATHLETE, {
      name: 'Up to the chapel',
      altitudes: Array.from({ length: 21 }, (_, index) => 40 + index * 2),
      elevationSource: 'dem',
      elevationResolutionMetres: 30,
    });
    await store.putSegment(climb);
    await store.putWorkout(
      workoutFor(LOCAL_ATHLETE, {
        name: 'Over and under',
        description: 'One of every kind of block.',
        blocks: BLOCKS,
      }),
    );

    // Everything the store can hold about a ride, on one in the library and on one
    // that was deleted and can still be brought back.
    const whole = wholeRide('Everything at once', 'a');
    await store.putFinishedRide({
      activity: { ...whole, routeId: loop.id },
      streams: streamSetFor(whole, { sampleCount: 60 }),
      laps: [
        lapFor(whole, 1, {
          averagePower: watts(191),
          maxPower: watts(377),
          averageHeartRate: beatsPerMinute(144),
          maxHeartRate: beatsPerMinute(163),
          averageCadence: revolutionsPerMinute(88),
          ascent: metres(57),
          partial: true,
        }),
      ],
    });
    await store.putActivityEfforts(LOCAL_ATHLETE, whole.id, [
      effortFor(LOCAL_ATHLETE, climb.id, whole.id, {
        startedAt: whole.startedAt,
        riderMassKilograms: 64.5,
      }),
      {
        ...effortFor(LOCAL_ATHLETE, climb.id, whole.id, {
          startedAt: unixSeconds(whole.startedAt + 900),
        }),
        drafted: true,
      },
    ]);
    const key = await store.getDeviceKey(LOCAL_ATHLETE);
    if (key !== undefined) {
      await store.putActivityRecord(await signedRecordFor(whole, signingKeyFor(key)));
    }
    const report = sideCameraReportFor(LOCAL_ATHLETE, whole.id);
    await store.putSideCameraReport({
      ...report,
      pose: {
        posed: 380,
        noRider: 11,
        unreadable: 4,
        source: 'computer',
        differences: { torso: -2.5, knee: 3.25, elbow: 1.5, head: -4, saddle: -0.5 },
      },
    });
    await store.putRideWriteUp({
      ...rideWriteUpFor(LOCAL_ATHLETE, whole.id),
      source: 'instance-local',
      instanceJobId: 'c0'.repeat(16),
    });
    const deleted = { ...wholeRide('Everything, then deleted', 'b'), routeId: loop.id };
    await store.putActivity(deleted);
    await store.moveActivityToRecentlyDeleted(LOCAL_ATHLETE, deleted.id, FIXTURE_EPOCH);

    // A recording stopped and not yet saved, with everything it carries for the ride.
    const recording = recordingFor(LOCAL_ATHLETE);
    const from = { at: recording.startedAt, movingTime: seconds(0) };
    const to = { at: unixSeconds(recording.startedAt + 30), movingTime: seconds(28) };
    const end = unixSeconds(recording.startedAt + 60);
    const lap = { from, to, distance: metres(240), ascent: metres(3), partial: true as const };
    await store.putRecordingSession({
      ...recording,
      state: 'stopped',
      updatedAt: end,
      savedAs: whole.id,
      pauses: [{ from: to.at, to: unixSeconds(to.at + 5), reason: 'manual' }],
      courseLaps: [lap],
      openCourseLap: { ...lap, from: to, to: { at: end, movingTime: seconds(55) } },
      roomRaces: RACES,
      workoutBlocks: BLOCKS.map((block, index) =>
        index === 0
          ? { outcome: 'cut-short', block, from, to, eased: true, startOffset: seconds(12) }
          : { outcome: 'skipped', block },
      ),
      workoutThreshold: watts(231),
      replans: REPLANS,
      replansDropped: 1,
      openWorld: true,
    });
    for (const chunk of chunksOf(recording, streamSetFor(whole, { sampleCount: 60 }), 30)) {
      await store.appendRecordingChunk(chunk);
    }
  });

  // No field here has the value a device with nothing kept reads, so a setting that
  // was lost shows: the test holds every one to that.
  // Not here: a sign-in to an instance and what is kept about one, and the
  // game's measuring switches, which no screen sets.
  writeThemeChoice(storage, 'light');
  writeAdvancedOpen(storage, 'pre-ride', true);
  writeCuePreference(storage, {
    enabled: true,
    volume: 0.7,
    muted: true,
    tone: true,
    blockNotes: false,
    countdown: false,
  });
  writeMenuSoundPreference(storage, { enabled: true, volume: 0.8 });
  // ⚠️ After the two above: each of them writes its own bus as well.
  writeAudioBus(storage, 'music', { volume: 0.3, muted: true });
  writeAudioBus(storage, 'effects', { volume: 0.4, muted: false });
  writeAudioBus(storage, 'cues', { volume: 0.6, muted: false });
  writeMasterMuted(storage, true);
  writeDeliveryAssist(storage, { widerWindows: true, obstacles: 'fewer', noFail: true });
  writeDeliveryProgress(storage, { day: 4, houses: 7, score: 21 });
  writeLevelProgress(storage, { finished: ['first-round'] });
  writeDraftReadingChoice(storage, false);
  writeGroupRideKept(storage, {
    on: true,
    targetSpeed: 9.25,
    bots: 7,
    kind: 'drop',
    walkthroughSeen: true,
    level: 'quiet',
    fade: false,
    riderPullSeconds: 40,
  });
  writeHolidayDecorations(storage, false);
  writeAnnouncementPreference(storage, {
    enabled: true,
    powerEverySeconds: 'never',
    distanceEvery: 'never',
    intervalLeadSeconds: 'never',
    climbLeadMetres: 'never',
  });
  writeHudLayout(storage, {
    hidden: ['graph'],
    textSize: 'extra-large',
    arrangement: 'focus',
    totalsStrip: true,
    route: 'compact',
    power: 'instant',
    delivery: 'everything',
    climbCallout: false,
  });
  writeRideChrome(storage, { autoHide: false, collapsed: ['route'] });
  writeLapRaceAssist(storage, {
    itemsOff: true,
    autoUse: true,
    noKnockBack: true,
    gentlerBots: true,
  });
  writeRideSkyChoice(storage, 'surprise');
  writeRiderDraftChoice(storage, false);
  writeSoloDraftChoice(storage, false);
  writeRealisticWorldChoice(storage, false);
  writeMapTilesChoice(storage, false);
  writeRideReadings(storage, {
    order: ['heartRate', 'power', 'speed', 'cadence'],
    hidden: ['cadence'],
    zoomed: true,
  });
  writeAnalysisEndpoint(
    { address: 'http://192.168.1.20:11434', model: 'made-up-model', switchedOn: true },
    storage,
  );
  writeSideAnalyserOnComputer(true, storage);
  writeInstanceAccount(storage, {
    origin: 'https://rides.example.org',
    instanceAthleteId: 'made-up-athlete',
  });
  createRememberedSensors(storage).remember({ id: TRAINER, name: 'Trainer', role: 'trainer' });
  createTrainerTargetMemory(storage).remember(TRAINER, watts(205), AT);
  browserDraftStorage(storage).write(
    addWaypoint(
      addWaypoint(
        emptyDraft(),
        geographicPosition(degreesLatitude(51.5), degreesLongitude(-0.12)),
        'freehand',
      ).draft,
      geographicPosition(degreesLatitude(51.51), degreesLongitude(-0.11)),
      'freehand',
    ).draft,
  );
  deviceBluetoothAsk(storage).noteAsked();
  markChangedBySync(storage, 'workout-1', AT);
}

/**
 * Every setting this device keeps outside the database, as the app reads it.
 * `olderMix` answers for a device that never kept the sound mix; one that did
 * must not be asked for it.
 */
export function readSettings(
  storage: Storage,
  olderMix: () => Pick<AudioMix, 'effects' | 'cues'> = () => {
    throw new Error('the mix was not kept, and its older keys were asked for');
  },
): Readonly<Record<string, unknown>> {
  return {
    theme: readThemeChoice(storage),
    advancedOpen: readAdvancedOpen(storage, 'pre-ride'),
    audioMix: readAudioMix(storage, olderMix),
    cues: readCuePreference(storage),
    deliveryAssist: readDeliveryAssist(storage),
    deliveryProgress: readDeliveryProgress(storage),
    levelProgress: readLevelProgress(storage),
    draftReading: readDraftReadingChoice(storage),
    groupRide: readGroupRideKept(storage),
    holidayDecorations: readHolidayDecorations(storage),
    announcements: readAnnouncementPreference(storage),
    hudLayout: readHudLayout(storage),
    rideChrome: readRideChrome(storage),
    lapRaceAssist: readLapRaceAssist(storage),
    rideSky: readRideSkyChoice(storage),
    riderDraft: readRiderDraftChoice(storage),
    soloDraft: readSoloDraftChoice(storage),
    realisticWorld: readRealisticWorldChoice(storage),
    mapTiles: readMapTilesChoice(storage),
    rideReadings: readRideReadings(storage),
    menuSounds: readMenuSoundPreference(storage),
    analysisEndpoint: readAnalysisEndpoint(storage),
    sideAnalyserOnComputer: readSideAnalyserOnComputer(storage),
    instanceAccount: readInstanceAccount(storage),
    rememberedSensors: createRememberedSensors(storage).list(),
    trainerTarget: createTrainerTargetMemory(storage).recall(TRAINER, AT),
    routeDraft: browserDraftStorage(storage).read(),
    bluetoothAsked: deviceBluetoothAsk(storage).askedBefore(),
    changedWorkouts: [...marksChangedBySync(storage)],
  };
}

/**
 * All the store holds for this device's rider, through the reads the screens make.
 *
 * ⚠️ Its type is left to the compiler: `fields.ts` reads from it what a release's
 * store can hold, so a type written here would hide a field from it.
 */
export async function readStore(store: ActivityStore, owner: AthleteId = LOCAL_ATHLETE) {
  const rides = await store.listActivitySummaries(owner);
  const routes = await store.listRoutes(owner);
  const segments = await store.listSegments(owner);
  const recordings = await store.readRecordingSessions(owner);
  const sessions = await store.listRecordingSessions(owner);
  const each = async <Id, Read>(ids: readonly Id[], read: (id: Id) => Promise<Read>) =>
    Promise.all(ids.map(read));
  const rideIds = rides.map((ride) => ride.id);
  return {
    athlete: await store.getAthlete(owner),
    rides,
    ridePages: await each(rideIds, async (id) => ({
      ride: await store.getActivity(owner, id),
      streams: await store.getStreamSet(owner, id),
      laps: await store.listLaps(owner, id),
      efforts: await store.listActivityEfforts(owner, id),
      signed: await store.getActivityRecord(owner, id),
      snapshots: await store.listRideSnapshots(owner, id),
      sideReport: await store.getSideCameraReport(owner, id),
      writeUp: await store.getRideWriteUp(owner, id),
      note: await store.getRiderText(owner, 'note', id),
    })),
    recentlyDeleted: await store.listRecentlyDeleted(owner, unixSeconds(FIXTURE_EPOCH)),
    routes,
    routeAttempts: await each(routes, async ({ id }) => store.listRouteAttempts(owner, id)),
    corridors: await each(routes, async ({ id }) => store.getWorldCorridor(owner, id)),
    workouts: await store.listWorkouts(owner),
    segments,
    efforts: await each(segments, async ({ id }) => store.listEfforts(owner, id)),
    matchCheckpoint: await store.getMatchCheckpoint(owner),
    zones: await store.listPrivacyZones(owner),
    pictures: await store.listCameraFrames(owner),
    framing: await store.getFramingReference(owner),
    goals: await store.listRiderTexts(owner, 'goal'),
    documents: await store.listRiderTexts(owner, 'document'),
    workoutGoals: await store.getWorkoutGoals(owner),
    recordings,
    recovered: await each(sessions, async ({ id }) => store.recoverRecording(owner, id)),
    syncBase: await store.listSyncBase(owner),
    trustedDevices: await store.listTrustedDeviceKeys(owner),
    deviceKey: await store.getDeviceKey(owner),
    trimKey: await store.getTrimKey(owner),
    riddenBlock: await store.getRiddenBlock(owner, RIDDEN_BLOCK),
  };
}

/** `riddenBlockFor`'s block for an athlete who is not one of the fixtures' three. */
const RIDDEN_BLOCK = 6269 * 2 ** 14 + 4685 - 10;
