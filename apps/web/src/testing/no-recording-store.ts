// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A checkpoint store that keeps nothing — #4401.
 *
 * For a test that needs a ride controller but never reads its recording back:
 * every write is acknowledged and dropped, and every read finds nothing. One
 * copy, so that a method added to {@link RecordingCheckpointStore} is added
 * here once rather than to every test that built its own literal.
 *
 * A test that asserts anything about what was recorded wants the real store
 * through `@onyourleft/store/testing`'s round-trip harness instead.
 *
 * Test support: imported only by tests.
 */

import type { RecordingCheckpointStore } from '../recording/recorder';

/** A fresh store that holds no recording, ever. */
export function noRecordingStore(): RecordingCheckpointStore {
  return {
    putRecordingSession: async (record) => Promise.resolve(record.id),
    appendRecordingChunk: async () => Promise.resolve(0),
    readRecordingSessions: async () => Promise.resolve({ sessions: [], unreadable: [] }),
    recoverRecording: async () => Promise.resolve(undefined),
    deleteRecordingSession: async () => Promise.resolve(false),
  };
}
