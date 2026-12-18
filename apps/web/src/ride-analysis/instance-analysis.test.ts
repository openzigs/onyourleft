// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A write-up asked of the rider's instance (#1102), against the real store and
 * a scripted instance (`instance-job-testing.ts`). Every save is read back
 * through a FRESH connection — the path the ride's page reads — never through
 * the handle that wrote it.
 */

import { unixSeconds } from '@onyourleft/domain';
import type { ActivityId, RideWriteUpRecord, SyncBaseRecord } from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  indexedDbStoreFactory,
  seedAthletes,
  seedRide,
  streamSetFor,
  type PersistentStore,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { ANALYSIS_AGENT_TEMPLATE_V1, passedScreen, screenSavedWriteUp } from '@onyourleft/analysis';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createInstanceAnalysis,
  INSTANCE_ASK_TEXT,
  INSTANCE_FAILURE_TEXT,
  instanceFailureText,
  MAXIMUM_RECONNECTS,
  PENDING_JOBS_STORAGE_KEY,
  pendingJobForgetter,
  reconnectDelayMilliseconds,
  syncedRideId,
  type InstanceAnalysisOptions,
  type PendingJobStorage,
} from './instance-analysis';
import type { InstanceJobView } from './instance-analysis-port';
import { exportEverything, MANIFEST_FILE_NAME } from '../transfer/export-everything';
import type { DownloadableFile } from '../transfer/store-port';
import { forgettingOnDelete } from '../library/store-port';
import { emptyLibraryStore } from '../library/testing';
import {
  failedWith,
  progress,
  scriptedJobs,
  section,
  startedWith,
  succeeded,
  withdrawn,
  SCRIPTED_JOB_ID,
  type ScriptedJobs,
} from './instance-job-testing';

const WRITE_UP = 'A steady ride. You held your power well through the middle section.';

const POSE = {
  differences: { torso: -9.5, elbow: 2.25 },
  posed: 2700,
  noRider: 41,
  unreadable: 6,
  source: 'computer' as const,
};

let harness: StoreHarness;
let writer: PersistentStore;

beforeEach(async () => {
  harness = createStoreHarness();
  await seedAthletes(harness);
  writer = indexedDbStoreFactory.open(harness.databaseName);
});

afterEach(async () => {
  writer.close();
  await harness.destroy();
});

async function seededRide(): Promise<ActivityId> {
  const ride = await seedRide(harness, ATHLETE_A);
  await harness.write(async (store) =>
    store.putStreamSet(streamSetFor(ride, { sampleCount: 1800 })),
  );
  return ride.id;
}

/** `localStorage`'s shape, in memory: a "reopened app" is a new controller over the same one. */
function memoryStorage(): PendingJobStorage & { readonly items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
    removeItem: (key) => {
      items.delete(key);
    },
  };
}

function controller(scripted: ScriptedJobs, overrides: Partial<InstanceAnalysisOptions> = {}) {
  return createInstanceAnalysis({
    store: writer,
    athleteId: ATHLETE_A,
    connected: () => true,
    session: async () => Promise.resolve(scripted.session),
    cameraConsented: () => false,
    now: () => unixSeconds(1_800_000_000),
    wait: async () => Promise.resolve(),
    ...overrides,
  });
}

async function saved(id: ActivityId): Promise<RideWriteUpRecord | undefined> {
  return harness.read(async (reader) => reader.getRideWriteUp(ATHLETE_A, id));
}

const live = (): AbortSignal => new AbortController().signal;

function recorder(): { views: InstanceJobView[]; push: (view: InstanceJobView) => void } {
  const views: InstanceJobView[] = [];
  return { views, push: (view) => views.push(view) };
}

describe('one press: start, follow, screen, save, acknowledge', () => {
  it('saves the write-up, read back on a fresh connection, and acknowledges the job', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([
      progress(1),
      section(1, 'First part.'),
      progress(2),
      section(2, 'Second part.'),
      succeeded(WRITE_UP),
    ]);
    const seen = recorder();
    const outcome = await controller(scripted).ask(id, 'instance-local', seen.push, live());
    expect(outcome).toStrictEqual({ kind: 'written' });
    const row = await saved(id);
    expect(row?.text).toBe(WRITE_UP);
    expect(row?.source).toBe('instance-local');
    expect(row?.templateId).toBe(ANALYSIS_AGENT_TEMPLATE_V1.id);
    expect(row?.templateVersion).toBe(ANALYSIS_AGENT_TEMPLATE_V1.version);
    expect(row?.includedPose).toBe(false);
    expect(scripted.acknowledged).toStrictEqual([SCRIPTED_JOB_ID]);
    // The page was handed each section, in order, as it came.
    expect(seen.views.at(-2)?.sections).toStrictEqual(['First part.', 'Second part.']);
    expect(seen.views.some((view) => view.phase === 'saving')).toBe(true);
  });

  it('saves the template version the instance ran, read back and exported (#2932)', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([succeeded(WRITE_UP, '2')]);
    const outcome = await controller(scripted).ask(id, 'instance-local', () => undefined, live());
    expect(outcome).toStrictEqual({ kind: 'written' });
    const row = await saved(id);
    expect(row?.templateId).toBe(ANALYSIS_AGENT_TEMPLATE_V1.id);
    expect(row?.templateVersion).toBe('2');
    // The job was still started under this device's own template version.
    expect(startedWith(scripted)?.templateVersion).toBe(ANALYSIS_AGENT_TEMPLATE_V1.version);
    // And the account export carries the version that was saved.
    const files: DownloadableFile[] = [];
    await harness.read(async (store) =>
      exportEverything({
        store,
        athleteId: ATHLETE_A,
        format: 'gpx',
        onFile: (file) => {
          files.push(file);
        },
      }),
    );
    const manifest = files.find((file) => file.fileName === MANIFEST_FILE_NAME);
    const activities = (
      JSON.parse(new TextDecoder().decode(manifest?.bytes)) as {
        activities: { activityId: string; rideWriteUp: { templateVersion: string } | null }[];
      }
    ).activities;
    expect(activities.find((each) => each.activityId === id)?.rideWriteUp?.templateVersion).toBe(
      '2',
    );
  });

  it('saves its own template’s version when the instance names none, as an older one does (#2932)', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([succeeded(WRITE_UP)]);
    await controller(scripted).ask(id, 'instance-local', () => undefined, live());
    expect((await saved(id))?.templateVersion).toBe(ANALYSIS_AGENT_TEMPLATE_V1.version);
  });

  it('sends the input, the agent template’s version and the source, and nothing else', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([succeeded(WRITE_UP)]);
    await controller(scripted).ask(id, 'instance-local', () => undefined, live());
    const body = startedWith(scripted);
    expect(Object.keys(body ?? {}).sort()).toStrictEqual(['input', 'source', 'templateVersion']);
    expect(body?.source).toBe('instance-local');
    expect(body?.templateVersion).toBe(ANALYSIS_AGENT_TEMPLATE_V1.version);
    expect(body?.input.sections.length).toBeGreaterThan(0);
  });

  it('does not save a write-up this device’s screen withholds, and keeps the earlier one', async () => {
    const id = await seededRide();
    const first = scriptedJobs([succeeded(WRITE_UP)]);
    await controller(first).ask(id, 'instance-local', () => undefined, live());
    const before = await saved(id);
    // "Edited on the instance": the instance passed it, this device does not.
    const edited = scriptedJobs([succeeded('Your knee opened to 12° at the bottom.')]);
    const outcome = await controller(edited).ask(id, 'instance-local', () => undefined, live());
    expect(outcome).toStrictEqual({
      kind: 'failed',
      text: INSTANCE_ASK_TEXT['withheld-on-device'],
    });
    expect(await saved(id)).toStrictEqual(before);
    expect(edited.acknowledged).toStrictEqual([]);
  });

  it('screens every section again, and one that fails takes back every one shown', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([
      section(1, 'First part.'),
      section(2, 'Second part.'),
      section(3, 'Your hip angle was 95°.'),
      section(4, 'Fourth part.'),
      failedWith('out-of-time'),
    ]);
    const seen = recorder();
    await controller(scripted).ask(id, 'instance-local', seen.push, live());
    for (const view of seen.views) {
      for (const text of view.sections) {
        expect(passedScreen(screenSavedWriteUp(text)), text).toBe(true);
      }
    }
    const after = seen.views.at(-1);
    expect(after?.withdrawn).toBe(true);
    expect(after?.sections).toStrictEqual([]);
  });

  it('takes back every section on the instance’s withdrawal, and says the instance withheld it', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([
      section(1, 'First part.'),
      withdrawn(),
      { kind: 'result', data: { status: 'withheld', reasons: ['angle'] } },
    ]);
    const seen = recorder();
    const outcome = await controller(scripted).ask(id, 'instance-local', seen.push, live());
    expect(outcome).toStrictEqual({ kind: 'failed', text: INSTANCE_FAILURE_TEXT.withheld });
    expect(seen.views.at(-1)?.withdrawn).toBe(true);
    expect(await saved(id)).toBeUndefined();
  });
});

/** This device's record that the ride was synced, as a sync writes it. */
async function synced(id: ActivityId): Promise<void> {
  await harness.write(async (store) =>
    store.putSyncBase({
      athleteId: ATHLETE_A,
      kind: 'activity',
      key: 'c'.repeat(64),
      activityId: id,
      localDigest: 'a'.repeat(64),
      remoteDigest: 'b'.repeat(64),
    }),
  );
}

describe('naming the ride, only when it is synced (#1229)', () => {
  it('names a ride this device has synced, by its own id, read from the store’s sync base', async () => {
    const id = await seededRide();
    await synced(id);
    const scripted = scriptedJobs([succeeded(WRITE_UP)]);
    await controller(scripted, { syncBase: writer }).ask(
      id,
      'instance-local',
      () => undefined,
      live(),
    );
    expect(startedWith(scripted)?.rideId).toBe(id);
    expect(await saved(id)).toBeDefined();
  });

  it('names no ride the sync base does not hold — written up without relative ages, never synced first', async () => {
    const id = await seededRide();
    const other = await seededRide();
    await synced(other);
    const scripted = scriptedJobs([succeeded(WRITE_UP)]);
    await controller(scripted, { syncBase: writer }).ask(
      id,
      'instance-local',
      () => undefined,
      live(),
    );
    expect(startedWith(scripted)).not.toHaveProperty('rideId');
    // One start and its stream: no sync route was called.
    expect(scripted.requests.map((request) => request.path)).toStrictEqual([
      '/v1/analysis/jobs',
      `/v1/analysis/jobs/${SCRIPTED_JOB_ID}/events`,
      `/v1/analysis/jobs/${SCRIPTED_JOB_ID}/ack`,
    ]);
    expect((await saved(id))?.text).toBe(WRITE_UP);
  });

  it('starts again naming no ride when the instance no longer holds the one the base names', async () => {
    const id = await seededRide();
    await synced(id);
    const scripted = scriptedJobs([succeeded(WRITE_UP)]);
    const channel = scripted.session.channel;
    const outcome = await controller(scripted, {
      syncBase: writer,
      session: async () =>
        Promise.resolve({
          ...scripted.session,
          channel: {
            ...scripted.session.channel,
            call: async (method, path, options) => {
              if ((options.body as { rideId?: unknown } | undefined)?.rideId !== undefined) {
                scripted.requests.push({ method, path, body: options.body });
                return Promise.resolve({
                  status: 400,
                  body: {
                    error: {
                      code: 'validation_failed',
                      fields: [
                        { field: 'rideId', problem: 'must be the synced id of one of your rides' },
                      ],
                    },
                  },
                });
              }
              return channel.call(method, path, options);
            },
          },
        }),
    }).ask(id, 'instance-local', () => undefined, live());
    expect(outcome).toStrictEqual({ kind: 'written' });
    const starts = scripted.requests.filter((request) => request.path === '/v1/analysis/jobs');
    expect(starts.map((request) => (request.body as { rideId?: string }).rideId)).toStrictEqual([
      id,
      undefined,
    ]);
  });

  it('does not start again for any other refusal', async () => {
    const id = await seededRide();
    await synced(id);
    const scripted = scriptedJobs([succeeded(WRITE_UP)]);
    scripted.startAnswer = { status: 409, body: { error: { code: 'job_running' } } };
    await controller(scripted, { syncBase: writer }).ask(
      id,
      'instance-local',
      () => undefined,
      live(),
    );
    expect(
      scripted.requests.filter((request) => request.path === '/v1/analysis/jobs'),
    ).toHaveLength(1);
  });

  it('reads a sync base that cannot be read, or none at all, as no ride synced', async () => {
    const id = 'ride-x' as ActivityId;
    const row = { kind: 'activity', activityId: id } as SyncBaseRecord;
    expect(await syncedRideId(undefined, ATHLETE_A, id)).toBeUndefined();
    expect(
      await syncedRideId(
        { listSyncBase: async () => Promise.reject(new Error('no')) },
        ATHLETE_A,
        id,
      ),
    ).toBeUndefined();
    expect(
      await syncedRideId({ listSyncBase: async () => Promise.resolve([row]) }, ATHLETE_A, id),
    ).toBe(id);
    // A write-up of the ride, synced, is not the ride synced.
    expect(
      await syncedRideId(
        { listSyncBase: async () => Promise.resolve([{ ...row, kind: 'write-up' }]) },
        ATHLETE_A,
        id,
      ),
    ).toBeUndefined();
  });
});

describe('failures are sentences', () => {
  it.each([
    'out-of-steps',
    'out-of-tool-calls',
    'out-of-time',
    'out-of-tokens',
    'out-of-context',
    'model-without-tools',
    'model-cut-off',
    'model-no-answer',
    'local_unavailable',
    'hosted_unavailable',
    'interrupted',
  ] as const)('says %s in its own sentence, and saves nothing', async (failure) => {
    const id = await seededRide();
    const outcome = await controller(scriptedJobs([failedWith(failure)])).ask(
      id,
      'instance-local',
      () => undefined,
      live(),
    );
    expect(outcome).toStrictEqual({ kind: 'failed', text: INSTANCE_FAILURE_TEXT[failure] });
    expect(await saved(id)).toBeUndefined();
  });

  it('says the local model is not available to the rider, not that the instance has none (#2634)', () => {
    // The operator may have a model and not have opened it to this rider.
    expect(INSTANCE_FAILURE_TEXT.local_unavailable).toMatch(
      /has not made its own model available to you/,
    );
    expect(INSTANCE_FAILURE_TEXT.local_unavailable).not.toMatch(/no model of its own/);
  });

  it.each([
    'analysis_off',
    'job_running',
    'rate_limited',
    'hosted_quota_used',
    'hosted_ceiling_reached',
  ] as const)('says a refused start’s %s in its own sentence', async (code) => {
    const id = await seededRide();
    const scripted = scriptedJobs();
    scripted.startAnswer = {
      status: code === 'analysis_off' ? 503 : 409,
      body: { error: { code } },
    };
    const outcome = await controller(scripted).ask(id, 'instance-local', () => undefined, live());
    expect(outcome).toStrictEqual({ kind: 'failed', text: INSTANCE_FAILURE_TEXT[code] });
    expect(scripted.streams()).toBe(0);
  });

  it('reads a code it does not know as the general sentence, never the code', () => {
    expect(instanceFailureText('model-on-fire')).toBe(INSTANCE_ASK_TEXT.failed);
    expect(instanceFailureText(undefined)).toBe(INSTANCE_ASK_TEXT.failed);
    // #4020: an inherited key is not a code this build knows.
    for (const code of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(instanceFailureText(code), code).toBe(INSTANCE_ASK_TEXT.failed);
    }
  });

  it('never says nothing was sent of a hold, whose request reached the instance (#4020)', () => {
    expect(INSTANCE_FAILURE_TEXT.account_unconfirmed).not.toMatch(/nothing was sent/i);
    expect(INSTANCE_FAILURE_TEXT.account_unconfirmed).toMatch(/nothing was kept/);
  });

  it('sends nothing with no instance, and says so', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([succeeded(WRITE_UP)]);
    const outcome = await controller(scripted, { connected: () => false }).ask(
      id,
      'instance-local',
      () => undefined,
      live(),
    );
    expect(outcome).toStrictEqual({ kind: 'failed', text: INSTANCE_ASK_TEXT['no-instance'] });
    expect(scripted.requests).toStrictEqual([]);
  });

  it('offers no source with no instance, and only the instance’s own model with one', () => {
    const scripted = scriptedJobs();
    expect(controller(scripted, { connected: () => false }).availableSources()).toStrictEqual([]);
    expect(controller(scripted).availableSources()).toStrictEqual(['instance-local']);
  });

  it('says what the closed session says, and sends nothing', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs();
    const outcome = await controller(scripted, {
      session: async () => Promise.resolve({ kind: 'closed', text: 'Closed for a reason.' }),
    }).ask(id, 'instance-local', () => undefined, live());
    expect(outcome).toStrictEqual({ kind: 'failed', text: 'Closed for a reason.' });
    expect(scripted.requests).toStrictEqual([]);
  });
});

describe('the pose summary goes only with camera consent (#809’s rule, ADR 0046 D-6)', () => {
  async function filmedRide(): Promise<ActivityId> {
    const id = await seededRide();
    await harness.write(async (store) =>
      store.putSideCameraReport({
        activityId: id,
        athleteId: ATHLETE_A,
        summary: 'Your position was compared across the session.',
        observations: [],
        pose: POSE,
      }),
    );
    return id;
  }

  it('sends it, and says so on the row, with the consent', async () => {
    const id = await filmedRide();
    const scripted = scriptedJobs([succeeded(WRITE_UP)]);
    await controller(scripted, { cameraConsented: () => true }).ask(
      id,
      'instance-local',
      () => undefined,
      live(),
    );
    expect(startedWith(scripted)?.input.pose).toBeDefined();
    expect(JSON.stringify(startedWith(scripted))).toContain('-9.5');
    expect((await saved(id))?.includedPose).toBe(true);
  });

  it('leaves it out without the consent', async () => {
    const id = await filmedRide();
    const scripted = scriptedJobs([succeeded(WRITE_UP)]);
    await controller(scripted).ask(id, 'instance-local', () => undefined, live());
    expect(startedWith(scripted)?.input.pose).toBeUndefined();
    expect(JSON.stringify(startedWith(scripted))).not.toContain('-9.5');
    expect((await saved(id))?.includedPose).toBe(false);
  });
});

describe('resume', () => {
  it('follows a dropped stream again after the last event, with no section twice', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([
      section(1, 'First part.'),
      section(2, 'Second part.'),
      section(3, 'Third part.'),
      succeeded(WRITE_UP),
    ]);
    scripted.cutAfter = 2;
    const seen = recorder();
    const outcome = await controller(scripted).ask(id, 'instance-local', seen.push, live());
    expect(outcome).toStrictEqual({ kind: 'written' });
    const streams = scripted.requests.filter((request) => request.method === 'GET');
    expect(streams.map((request) => request.lastEventId)).toStrictEqual([undefined, '2']);
    expect(seen.views.some((view) => view.phase === 'reconnecting')).toBe(true);
    const shown = seen.views.at(-2)?.sections ?? [];
    expect(shown).toStrictEqual(['First part.', 'Second part.', 'Third part.']);
  });

  it('picks a job up on a page opened again in the same tab, after the last event it saw', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([section(1, 'First part.'), section(2, 'Second part.')]);
    scripted.holdAfter = 2;
    const port = controller(scripted);
    const leaving = new AbortController();
    const first = recorder();
    const asked = port.ask(id, 'instance-local', first.push, leaving.signal);
    await until(() => (first.views.at(-1)?.sections.length ?? 0) === 2);
    leaving.abort();
    expect(await asked).toStrictEqual({ kind: 'detached' });
    expect(port.pendingJob(id)).toBe(true);

    scripted.push(section(3, 'Third part.'), succeeded(WRITE_UP));
    scripted.release();
    const second = recorder();
    expect(await port.followAgain(id, second.push, live())).toStrictEqual({ kind: 'written' });
    const resumed = scripted.requests.filter((request) => request.method === 'GET').at(-1);
    expect(resumed?.lastEventId).toBe('2');
    expect(second.views.find((view) => view.sections.length === 3)?.sections).toStrictEqual([
      'First part.',
      'Second part.',
      'Third part.',
    ]);
    expect(port.pendingJob(id)).toBe(false);
  });

  it('picks a job up after the app is reopened, from its first event, with no section twice', async () => {
    const id = await seededRide();
    const storage = memoryStorage();
    const scripted = scriptedJobs([section(1, 'First part.')]);
    scripted.holdAfter = 1;
    const leaving = new AbortController();
    const asked = controller(scripted, { pending: storage }).ask(
      id,
      'instance-local',
      () => undefined,
      leaving.signal,
    );
    await until(() => storage.items.has(PENDING_JOBS_STORAGE_KEY) && scripted.streams() === 1);
    leaving.abort();
    await asked;
    // Ids only: nothing of the ride and nothing a model wrote.
    expect(storage.items.get(PENDING_JOBS_STORAGE_KEY)).not.toContain('First part');

    scripted.push(section(2, 'Second part.'), succeeded(WRITE_UP));
    scripted.release();
    const reopened = controller(scripted, { pending: storage });
    expect(reopened.pendingJob(id)).toBe(true);
    const seen = recorder();
    expect(await reopened.followAgain(id, seen.push, live())).toStrictEqual({ kind: 'written' });
    expect(scripted.requests.filter((r) => r.method === 'GET').at(-1)?.lastEventId).toBeUndefined();
    expect(seen.views.at(-2)?.sections).toStrictEqual(['First part.', 'Second part.']);
    expect(storage.items.has(PENDING_JOBS_STORAGE_KEY)).toBe(false);
    expect((await saved(id))?.text).toBe(WRITE_UP);
  });

  it('stops following after its tries, keeps the job, and says it carries on', async () => {
    const id = await seededRide();
    // Every stream is cut before its first event, so no event resets the count.
    const scripted = scriptedJobs();
    scripted.cutAfter = 0;
    const waits: number[] = [];
    const port = controller(scripted, {
      wait: async (milliseconds) => {
        waits.push(milliseconds);
        scripted.cutAfter = 0;
        return Promise.resolve();
      },
    });
    const outcome = await port.ask(id, 'instance-local', () => undefined, live());
    expect(outcome).toStrictEqual({ kind: 'failed', text: INSTANCE_ASK_TEXT.dropped });
    expect(waits).toStrictEqual([1, 2, 3, 4, 5, 6].map(reconnectDelayMilliseconds));
    expect(waits).toHaveLength(MAXIMUM_RECONNECTS);
    expect(port.pendingJob(id)).toBe(true);
  });

  it('waits longer between tries, up to fifteen seconds', () => {
    expect([1, 2, 3, 4, 5, 6].map(reconnectDelayMilliseconds)).toStrictEqual([
      1_000, 2_000, 4_000, 8_000, 15_000, 15_000,
    ]);
  });

  it('forgets a job the instance no longer has, and says so', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs();
    scripted.streamRefusal = { status: 404, body: { error: { code: 'not_found' } } };
    const port = controller(scripted);
    const outcome = await port.ask(id, 'instance-local', () => undefined, live());
    expect(outcome).toStrictEqual({ kind: 'failed', text: INSTANCE_ASK_TEXT.gone });
    expect(port.pendingJob(id)).toBe(false);
  });
});

describe('cancel', () => {
  it('asks the instance to stop, and the follow ends with the cancel’s sentence', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([section(1, 'First part.')]);
    scripted.holdAfter = 1;
    const port = controller(scripted);
    const seen = recorder();
    const asked = port.ask(id, 'instance-local', seen.push, live());
    await until(() => seen.views.some((view) => view.sections.length === 1));
    await port.cancel(id);
    expect(await asked).toStrictEqual({ kind: 'failed', text: INSTANCE_ASK_TEXT.cancelled });
    expect(scripted.cancelled).toStrictEqual([SCRIPTED_JOB_ID]);
    expect(await saved(id)).toBeUndefined();
    expect(port.pendingJob(id)).toBe(false);
  });

  it('starts nothing when Cancel is pressed before the start is sent', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([section(1, 'First part.')]);
    scripted.holdAfter = 1;
    let open: (() => void) | undefined;
    const port = controller(scripted, {
      session: async () =>
        new Promise((resolve) => {
          open = () => {
            resolve(scripted.session);
          };
        }),
    });
    const asked = port.ask(id, 'instance-local', () => undefined, live());
    await until(() => open !== undefined);
    await port.cancel(id);
    open?.();
    expect(await asked).toStrictEqual({ kind: 'failed', text: INSTANCE_ASK_TEXT.cancelled });
    // Cancelled before the start was sent: nothing was.
    expect(scripted.requests).toStrictEqual([]);
  });

  it('sends a cancel pressed while the start was on its way, once the instance answers it', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([section(1, 'First part.')]);
    scripted.holdAfter = 1;
    let answer: (() => void) | undefined;
    const call = scripted.session.channel.call.bind(scripted.session.channel);
    const port = controller(scripted, {
      session: async () =>
        Promise.resolve({
          ...scripted.session,
          channel: {
            ...scripted.session.channel,
            call: async (method, path, options) => {
              if (path === '/v1/analysis/jobs') {
                await new Promise<void>((resolve) => {
                  answer = resolve;
                });
              }
              return call(method, path, options);
            },
          },
        }),
    });
    const asked = port.ask(id, 'instance-local', () => undefined, live());
    await until(() => answer !== undefined);
    await port.cancel(id);
    answer?.();
    expect(await asked).toStrictEqual({ kind: 'failed', text: INSTANCE_ASK_TEXT.cancelled });
    expect(scripted.cancelled).toStrictEqual([SCRIPTED_JOB_ID]);
  });

  it('letting go is not a cancel: the instance is asked nothing', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([section(1, 'First part.')]);
    scripted.holdAfter = 1;
    const leaving = new AbortController();
    const asked = controller(scripted).ask(id, 'instance-local', () => undefined, leaving.signal);
    await until(() => scripted.streams() === 1);
    leaving.abort();
    expect(await asked).toStrictEqual({ kind: 'detached' });
    expect(scripted.cancelled).toStrictEqual([]);
  });
});

/** Turn the event loop until `done` holds. */
async function until(done: () => boolean): Promise<void> {
  for (let turn = 0; turn < 500; turn += 1) {
    if (done()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error('never happened');
}

describe('a ride deleted takes its pending job with it (#1102)', () => {
  /** A job started, then the page left: the note holds it, as after an app closed mid-job. */
  async function leftPending(
    scripted: ScriptedJobs,
    storage: ReturnType<typeof memoryStorage>,
    id: ActivityId,
  ): Promise<void> {
    scripted.holdAfter = 1;
    const leaving = new AbortController();
    const asked = controller(scripted, { pending: storage }).ask(
      id,
      'instance-local',
      () => undefined,
      leaving.signal,
    );
    await until(() => storage.items.has(PENDING_JOBS_STORAGE_KEY) && scripted.streams() === 1);
    leaving.abort();
    await asked;
  }

  it('is never followed again once the library has deleted the ride, through the real store', async () => {
    const id = await seededRide();
    const storage = memoryStorage();
    const scripted = scriptedJobs([section(1, 'First part.')]);
    await leftPending(scripted, storage, id);
    expect(controller(scripted, { pending: storage }).pendingJob(id)).toBe(true);

    const library = forgettingOnDelete(writer, [pendingJobForgetter(storage)]);
    // #1431: a rider's Delete moves the ride to Recently deleted; the job goes then.
    expect(await library.moveActivityToRecentlyDeleted(ATHLETE_A, id, unixSeconds(1))).toBe(true);
    expect(await harness.read(async (reader) => reader.getActivity(ATHLETE_A, id))).toBeUndefined();

    const reopened = controller(scripted, { pending: storage });
    expect(reopened.pendingJob(id)).toBe(false);
    const streamsBefore = scripted.streams();
    expect(await reopened.followAgain(id, () => undefined, live())).toStrictEqual({
      kind: 'detached',
    });
    expect(scripted.streams()).toBe(streamsBefore);
    expect(storage.items.has(PENDING_JOBS_STORAGE_KEY)).toBe(false);
  });

  it('takes only that ride’s entry, and keeps the others', () => {
    const storage = memoryStorage();
    storage.setItem(
      PENDING_JOBS_STORAGE_KEY,
      JSON.stringify({
        gone: { jobId: 'j1', source: 'instance-local', includedPose: false },
        kept: { jobId: 'j2', source: 'instance-local', includedPose: false },
      }),
    );
    pendingJobForgetter(storage).forgetRide('gone' as ActivityId);
    expect(JSON.parse(storage.items.get(PENDING_JOBS_STORAGE_KEY) ?? '{}')).toStrictEqual({
      kept: { jobId: 'j2', source: 'instance-local', includedPose: false },
    });
  });

  it('removes a note it cannot read, and leaves no note where there was none', () => {
    const storage = memoryStorage();
    pendingJobForgetter(storage).forgetRide('any' as ActivityId);
    expect(storage.items.has(PENDING_JOBS_STORAGE_KEY)).toBe(false);
    storage.setItem(PENDING_JOBS_STORAGE_KEY, '{not json');
    pendingJobForgetter(storage).forgetRide('any' as ActivityId);
    expect(storage.items.has(PENDING_JOBS_STORAGE_KEY)).toBe(false);
  });

  it('keeps the job when the delete threw, because the ride may still be there', async () => {
    const id = await seededRide();
    const storage = memoryStorage();
    const scripted = scriptedJobs([section(1, 'First part.')]);
    await leftPending(scripted, storage, id);
    const refusing = forgettingOnDelete(
      emptyLibraryStore({
        moveActivityToRecentlyDeleted: async () => Promise.reject(new Error('refused')),
      }),
      [pendingJobForgetter(storage)],
    );
    await expect(
      refusing.moveActivityToRecentlyDeleted(ATHLETE_A, id, unixSeconds(1)),
    ).rejects.toThrow('refused');
    expect(controller(scripted, { pending: storage }).pendingJob(id)).toBe(true);
  });
});

describe('the hosted source (#1251)', () => {
  const ENDPOINT = 'https://models.example';

  it('is offered only while there is a service to name, and never with no instance', () => {
    const scripted = scriptedJobs();
    const offered = controller(scripted, {
      hosted: { endpoint: () => ENDPOINT, sendGuard: async () => Promise.resolve(true) },
    });
    expect(offered.availableSources()).toStrictEqual(['instance-local', 'instance-hosted']);
    expect(offered.hostedEndpoint()).toBe(ENDPOINT);
    const none = controller(scripted, {
      hosted: { endpoint: () => undefined, sendGuard: async () => Promise.resolve(true) },
    });
    expect(none.availableSources()).toStrictEqual(['instance-local']);
    expect(none.hostedEndpoint()).toBeUndefined();
    const signedOut = controller(scripted, {
      connected: () => false,
      hosted: { endpoint: () => ENDPOINT, sendGuard: async () => Promise.resolve(true) },
    });
    expect(signedOut.availableSources()).toStrictEqual([]);
    expect(signedOut.hostedEndpoint()).toBeUndefined();
  });

  it('gives the instance the masking list BEFORE it starts a hosted job, through that job’s session', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([succeeded(WRITE_UP)]);
    const order: string[] = [];
    const outcome = await controller(scripted, {
      hosted: {
        endpoint: () => ENDPOINT,
        sendGuard: async (session) => {
          expect(session).toBe(scripted.session);
          order.push(`guard, after ${String(scripted.requests.length)} requests`);
          return Promise.resolve(true);
        },
      },
    }).ask(id, 'instance-hosted', () => undefined, live());
    expect(outcome).toStrictEqual({ kind: 'written' });
    expect(order).toStrictEqual(['guard, after 0 requests']);
    expect(startedWith(scripted)?.source).toBe('instance-hosted');
    expect((await saved(id))?.source).toBe('instance-hosted');
  });

  it('starts no job when the list could not be given to the instance, and says so', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([succeeded(WRITE_UP)]);
    const outcome = await controller(scripted, {
      hosted: { endpoint: () => ENDPOINT, sendGuard: async () => Promise.resolve(false) },
    }).ask(id, 'instance-hosted', () => undefined, live());
    expect(outcome).toStrictEqual({
      kind: 'failed',
      text: INSTANCE_ASK_TEXT['masking-not-sent'],
    });
    expect(scripted.requests).toStrictEqual([]);
    expect(await saved(id)).toBeUndefined();
  });

  // #1228: consent off — withdrawn after the page was drawn, or never given —
  // sends nothing hosted: not the masking list, not the ride.
  it.each([
    ['the offer is gone at the press', true],
    ['no hosted source was built', false],
  ] as const)(
    'sends nothing when %s, and says the service is not available',
    async (_name, built) => {
      const id = await seededRide();
      const scripted = scriptedJobs([succeeded(WRITE_UP)]);
      let guards = 0;
      const outcome = await controller(
        scripted,
        built
          ? {
              hosted: {
                endpoint: () => undefined,
                sendGuard: async () => {
                  guards += 1;
                  return Promise.resolve(true);
                },
              },
            }
          : {},
      ).ask(id, 'instance-hosted', () => undefined, live());
      expect(outcome).toStrictEqual({
        kind: 'failed',
        text: INSTANCE_FAILURE_TEXT.hosted_unavailable,
      });
      expect(guards).toBe(0);
      expect(scripted.requests).toStrictEqual([]);
      expect(await saved(id)).toBeUndefined();
    },
  );

  it('names the service the press named in a hosted start, and none in a local one (#1796)', async () => {
    const id = await seededRide();
    const hosted = scriptedJobs([succeeded(WRITE_UP)]);
    await controller(hosted, {
      hosted: { endpoint: () => ENDPOINT, sendGuard: async () => Promise.resolve(true) },
    }).ask(id, 'instance-hosted', () => undefined, live());
    expect(startedWith(hosted)?.endpoint).toBe(ENDPOINT);
    const local = scriptedJobs([succeeded(WRITE_UP)]);
    await controller(local, {
      hosted: { endpoint: () => ENDPOINT, sendGuard: async () => Promise.resolve(true) },
    }).ask(id, 'instance-local', () => undefined, live());
    expect(startedWith(local)).not.toHaveProperty('endpoint');
  });

  it('says the service changed, and keeps nothing, when the instance’s consent names another (#1796)', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([succeeded(WRITE_UP)]);
    scripted.startAnswer = {
      status: 400,
      body: {
        error: {
          code: 'validation_failed',
          fields: [
            { field: 'endpoint', problem: 'must be the service your recorded consent names' },
          ],
        },
      },
    };
    const outcome = await controller(scripted, {
      hosted: { endpoint: () => ENDPOINT, sendGuard: async () => Promise.resolve(true) },
    }).ask(id, 'instance-hosted', () => undefined, live());
    expect(outcome).toStrictEqual({ kind: 'failed', text: INSTANCE_ASK_TEXT['service-moved'] });
    expect(
      scripted.requests.filter((request) => request.path === '/v1/analysis/jobs'),
    ).toHaveLength(1);
    expect(await saved(id)).toBeUndefined();
  });

  /**
   * An instance older than #1796, as `jobs.ts` on `main` before it was: every
   * body key it does not know is refused with these exact words, and the
   * service is never checked.
   */
  function olderInstance(
    scripted: ScriptedJobs,
    known: readonly string[] = ['input', 'templateVersion', 'source', 'rideId'],
  ): ScriptedJobs['session'] {
    const channel = scripted.session.channel;
    return {
      ...scripted.session,
      channel: {
        ...channel,
        call: async (method, path, options) => {
          const unknown =
            path === '/v1/analysis/jobs'
              ? Object.keys((options.body ?? {}) as object).find((key) => !known.includes(key))
              : undefined;
          if (unknown !== undefined) {
            scripted.requests.push({ method, path, body: options.body });
            return Promise.resolve({
              status: 400,
              body: {
                error: {
                  code: 'validation_failed',
                  fields: [{ field: unknown, problem: 'is not a field of a job' }],
                },
              },
            });
          }
          return channel.call(method, path, options);
        },
      },
    };
  }

  it('starts a hosted job on an instance older than #1796 by sending it again without the service it does not know', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([succeeded(WRITE_UP)]);
    const outcome = await controller(scripted, {
      session: async () => Promise.resolve(olderInstance(scripted)),
      hosted: { endpoint: () => ENDPOINT, sendGuard: async () => Promise.resolve(true) },
    }).ask(id, 'instance-hosted', () => undefined, live(), ENDPOINT);
    expect(outcome).toStrictEqual({ kind: 'written' });
    const starts = scripted.requests.filter((request) => request.path === '/v1/analysis/jobs');
    expect(starts.map((request) => (request.body as { endpoint?: string }).endpoint)).toStrictEqual(
      [ENDPOINT, undefined],
    );
    expect((await saved(id))?.source).toBe('instance-hosted');
  });

  it('on an instance older than #1229 too, drops the ride and the service it does not know, each once', async () => {
    const id = await seededRide();
    await synced(id);
    const scripted = scriptedJobs([succeeded(WRITE_UP)]);
    const outcome = await controller(scripted, {
      syncBase: writer,
      session: async () =>
        Promise.resolve(olderInstance(scripted, ['input', 'templateVersion', 'source'])),
      hosted: { endpoint: () => ENDPOINT, sendGuard: async () => Promise.resolve(true) },
    }).ask(id, 'instance-hosted', () => undefined, live(), ENDPOINT);
    expect(outcome).toStrictEqual({ kind: 'written' });
    const starts = scripted.requests.filter((request) => request.path === '/v1/analysis/jobs');
    expect(
      starts.map((request) => {
        const body = request.body as { rideId?: string; endpoint?: string };
        return [body.rideId, body.endpoint];
      }),
    ).toStrictEqual([
      [id, ENDPOINT],
      [undefined, ENDPOINT],
      [undefined, undefined],
    ]);
  });

  it('never sends a start again without the service when the instance refused the service itself (#1796)', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([succeeded(WRITE_UP)]);
    let starts = 0;
    const channel = scripted.session.channel;
    const outcome = await controller(scripted, {
      session: async () =>
        Promise.resolve({
          ...scripted.session,
          channel: {
            ...channel,
            call: async (method, path, options) => {
              if (path !== '/v1/analysis/jobs') return channel.call(method, path, options);
              starts += 1;
              // Refuses any start: with the service named, that it is another;
              // without it, that it is missing — as `jobs.ts` does since #1796.
              return Promise.resolve({
                status: 400,
                body: {
                  error: {
                    code: 'validation_failed',
                    fields: [
                      {
                        field: 'endpoint',
                        problem: 'must be the service your recorded consent names',
                      },
                    ],
                  },
                },
              });
            },
          },
        }),
      hosted: { endpoint: () => ENDPOINT, sendGuard: async () => Promise.resolve(true) },
    }).ask(id, 'instance-hosted', () => undefined, live(), ENDPOINT);
    expect(outcome).toStrictEqual({ kind: 'failed', text: INSTANCE_ASK_TEXT['service-moved'] });
    expect(starts).toBe(1);
    expect(await saved(id)).toBeUndefined();
  });

  it('names the service the page showed, not one this device noted after the press (#1796)', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([succeeded(WRITE_UP)]);
    let held = ENDPOINT;
    await controller(scripted, {
      hosted: {
        endpoint: () => held,
        sendGuard: async () => {
          // Another tab notes another service while the list is being sent.
          held = 'https://other-models.example';
          return Promise.resolve(true);
        },
      },
    }).ask(id, 'instance-hosted', () => undefined, live(), ENDPOINT);
    expect(startedWith(scripted)?.endpoint).toBe(ENDPOINT);
  });

  it('sends nothing, and says the service changed, when the page showed another service than this device now holds (#1796)', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([succeeded(WRITE_UP)]);
    let guards = 0;
    const outcome = await controller(scripted, {
      hosted: {
        endpoint: () => 'https://other-models.example',
        sendGuard: async () => {
          guards += 1;
          return Promise.resolve(true);
        },
      },
    }).ask(id, 'instance-hosted', () => undefined, live(), ENDPOINT);
    expect(outcome).toStrictEqual({ kind: 'failed', text: INSTANCE_ASK_TEXT['service-moved'] });
    expect(guards).toBe(0);
    expect(scripted.requests).toStrictEqual([]);
    expect(await saved(id)).toBeUndefined();
  });

  it('does not send the list for a job on the instance’s own model', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([succeeded(WRITE_UP)]);
    let sent = 0;
    await controller(scripted, {
      hosted: {
        endpoint: () => ENDPOINT,
        sendGuard: async () => {
          sent += 1;
          return Promise.resolve(true);
        },
      },
    }).ask(id, 'instance-local', () => undefined, live());
    expect(sent).toBe(0);
  });
});

describe('what the job sent, kept by its id and asked for by it — #1741', () => {
  const JOB = '0123456789abcdef0123456789abcdef';

  it('saves the instance’s job id with the write-up, read back on a fresh connection', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([succeeded(WRITE_UP)]);
    scripted.startAnswer = { status: 202, body: { jobId: JOB } };
    expect(await controller(scripted).ask(id, 'instance-local', () => undefined, live())).toEqual({
      kind: 'written',
    });
    expect((await saved(id))?.instanceJobId).toBe(JOB);
  });

  it('saves the write-up without an id the store would refuse, rather than losing it', async () => {
    const id = await seededRide();
    const scripted = scriptedJobs([succeeded(WRITE_UP)]);
    // `job-1`: a job id the instance may name, and not one the store keeps.
    expect(await controller(scripted).ask(id, 'instance-local', () => undefined, live())).toEqual({
      kind: 'written',
    });
    const row = await saved(id);
    expect(row?.text).toBe(WRITE_UP);
    expect(row !== undefined && 'instanceJobId' in row).toBe(false);
  });

  it('asks the job’s own path over the sealed session, and reads each request as text', async () => {
    const scripted = scriptedJobs();
    scripted.sentAnswer = {
      status: 200,
      body: {
        source: 'instance-hosted',
        requests: [
          {
            at: 1_800_000_000_000,
            system: 'The rules.',
            messages: [
              { role: 'user', text: 'The whole ride.' },
              {
                role: 'assistant',
                text: '',
                // An `input` is never stored now (#4193); one an older instance
                // kept is not shown either.
                calls: [{ callId: 'call-1', toolName: 'goals', input: { which: 'all' } }],
              },
              { role: 'tool', results: [{ callId: 'call-1', toolName: 'goals', text: 'Goal.' }] },
              // Not a message this build reads: left out, never shown raw.
              { role: 'system', text: 'Hidden.' },
              { role: 'tool', results: [{ callId: 'c2', text: 'No tool named.' }] },
            ],
            tools: ['goals'],
          },
          { at: 'not a time', system: 'Dropped.', messages: [] },
        ],
      },
    };
    expect(await controller(scripted).sentRecord(JOB)).toStrictEqual({
      kind: 'record',
      source: 'instance-hosted',
      requests: [
        {
          at: 1_800_000_000_000,
          parts: [
            { from: 'instructions', text: 'The rules.' },
            { from: 'ride', text: 'The whole ride.' },
            { from: 'model', tool: 'goals', text: '' },
            { from: 'tool', tool: 'goals', text: 'Goal.' },
          ],
        },
      ],
    });
    expect(scripted.requests.at(-1)).toStrictEqual({
      method: 'GET',
      path: `/v1/analysis/jobs/${JOB}/sent`,
    });
  });

  it('tells a job the instance no longer keeps from an answer it cannot read, and a closed session', async () => {
    const gone = scriptedJobs();
    expect(await controller(gone).sentRecord(JOB)).toStrictEqual({ kind: 'gone' });
    const odd = scriptedJobs();
    odd.sentAnswer = { status: 200, body: { source: 'elsewhere', requests: [] } };
    expect(await controller(odd).sentRecord(JOB)).toStrictEqual({ kind: 'unreadable' });
    const closed = scriptedJobs();
    expect(
      await controller(closed, {
        session: async () => Promise.resolve({ kind: 'closed', text: 'Not signed in.' }),
      }).sentRecord(JOB),
    ).toStrictEqual({ kind: 'unreadable' });
    // A path that is not a job id is never asked.
    expect(await controller(closed).sentRecord('../account')).toStrictEqual({ kind: 'gone' });
    expect(closed.requests).toStrictEqual([]);
  });
});
