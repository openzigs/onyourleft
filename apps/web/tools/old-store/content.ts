// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a rider's device holds, written and read through the app's own code.
 *
 * ⚠️ **Two versions of the app run this file.** `make.sh` copies it into a
 * checkout of a release's tag, where {@link fillDevice} writes with that
 * release's code and {@link readStore} and {@link readSettings} say what it read
 * back; the test then reads with today's. So it may import only what both have.
 *
 * The rides, places and names are made up: `@onyourleft/store/testing`'s.
 */

import {
  beatsPerMinute,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  kilograms,
  metres,
  seconds,
  unixSeconds,
  watts,
} from '@onyourleft/domain';
import { deviceId } from '@onyourleft/sensors';
import { type ActivityStore, type AthleteId, type StreamChannel } from '@onyourleft/store';
import {
  FIXTURE_EPOCH,
  lapFor,
  resetFixtureIds,
  rideFor,
  routeFor,
  seedEveryTable,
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
import { readAudioMix, writeAudioBus, writeMasterMuted } from '../../src/game/audio-mix';
import { cueBus, readCuePreference, writeCuePreference } from '../../src/game/cue-preference';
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
    });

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
    await store.putRoute(routeFor(LOCAL_ATHLETE, { loop: false, name: 'Out to the mill' }));
    await store.putWorkout(workoutFor(LOCAL_ATHLETE, { name: 'Over and under' }));
  });

  // No choice here is the default: a setting that was lost would read as it.
  // Not here: a sign-in to an instance and what is kept about one, and the
  // game's measuring switches, which no screen sets.
  writeThemeChoice(storage, 'light');
  writeAdvancedOpen(storage, 'pre-ride', true);
  writeAudioBus(storage, 'music', { volume: 0.3, muted: true });
  writeAudioBus(storage, 'effects', { volume: 0.4, muted: true });
  writeMasterMuted(storage, true);
  writeCuePreference(storage, {
    ...readCuePreference(storage),
    volume: 0.7,
    muted: true,
    countdown: false,
  });
  writeAudioBus(storage, 'cues', cueBus(readCuePreference(storage)));
  writeDeliveryAssist(storage, { widerWindows: true, obstacles: 'fewer', noFail: true });
  writeDeliveryProgress(storage, { day: 4, houses: 7, score: 21 });
  writeLevelProgress(storage, { finished: ['first-round'] });
  writeDraftReadingChoice(storage, false);
  writeGroupRideKept(storage, { ...readGroupRideKept(storage), on: true, bots: 7, fade: false });
  writeHolidayDecorations(storage, false);
  writeAnnouncementPreference(storage, {
    enabled: true,
    powerEverySeconds: 'never',
    distanceEvery: 'never',
    intervalLeadSeconds: 'never',
    climbLeadMetres: 'never',
  });
  writeHudLayout(storage, {
    ...readHudLayout(storage),
    hidden: ['graph'],
    textSize: 'extra-large',
    totalsStrip: true,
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
  writeMenuSoundPreference(storage, { enabled: true, volume: 0.8 });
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

/** Every setting this device keeps outside the database, as the app reads it. */
export function readSettings(storage: Storage): Readonly<Record<string, unknown>> {
  return {
    theme: readThemeChoice(storage),
    advancedOpen: readAdvancedOpen(storage, 'pre-ride'),
    audioMix: readAudioMix(storage, () => {
      throw new Error('the mix was not kept, and its older keys were asked for');
    }),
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

/** All the store holds for this device's rider, through the reads the screens make. */
export async function readStore(
  store: ActivityStore,
  owner: AthleteId = LOCAL_ATHLETE,
): Promise<Readonly<Record<string, unknown>>> {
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
