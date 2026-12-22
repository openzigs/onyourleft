// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The shared no-op checkpoint store — #4401. Every write is acknowledged as
 * the tests that used to carry their own copy acknowledged it, and every read
 * finds nothing.
 */

import { athleteId, recordingSessionId } from '@onyourleft/store';
import { describe, expect, it } from 'vitest';

import type { RecordingCheckpointStore } from '../recording/recorder';

import { noRecordingStore } from './no-recording-store';

const OWNER = athleteId('no-recording');
const SESSION = recordingSessionId('no-recording-ride');

type SessionHeader = Parameters<RecordingCheckpointStore['putRecordingSession']>[0];
type Chunk = Parameters<RecordingCheckpointStore['appendRecordingChunk']>[0];

describe('noRecordingStore — #4401', () => {
  it('acknowledges a session header with its own id', async () => {
    const header = { id: SESSION } as unknown as SessionHeader;
    await expect(noRecordingStore().putRecordingSession(header)).resolves.toBe(SESSION);
  });

  it('acknowledges a chunk and keeps it nowhere', async () => {
    const store = noRecordingStore();
    await expect(store.appendRecordingChunk({} as unknown as Chunk)).resolves.toBe(0);
    await expect(store.readRecordingSessions(OWNER)).resolves.toEqual({
      sessions: [],
      unreadable: [],
    });
    await expect(store.recoverRecording(OWNER, SESSION)).resolves.toBeUndefined();
  });

  it('has nothing to delete', async () => {
    await expect(noRecordingStore().deleteRecordingSession(OWNER, SESSION)).resolves.toBe(false);
  });

  it('is a fresh object each call, so no test shares another test’s spies', () => {
    expect(noRecordingStore()).not.toBe(noRecordingStore());
  });
});
