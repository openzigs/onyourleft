// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Whether a rider wants the ride's sounds, how loud, and whether they are muted
 * — #400, kept where #395 decided the announcements are kept.
 *
 * ## Off by default
 *
 * Nothing sounds until a rider turns it on: sound nobody asked for is the
 * audio form of the live region `StatusMessage.tsx` refuses to add unasked.
 *
 * ## ⚠️ The mute and the volume are WCAG 2.2 SC 1.4.2 (Audio Control, Level A)
 *
 * *"If any audio on a web page plays automatically for more than 3 seconds,
 * either a mechanism is available to pause or stop the audio, or a mechanism
 * is available to control audio volume independently from the overall system
 * volume level."* A continuous tone is exactly that, so both are conformance
 * rather than polish — and both are reachable DURING a ride
 * (`SoundControls.tsx`), not only from Settings, because a rider who cannot
 * stop the sound has no way out.
 *
 * ## On the device, like the announcements
 *
 * `localStorage`, wrapped, on `announce-preference.ts`'s reasoning and with its
 * storage port: a blocked or junk store renders the defaults, field by field.
 *
 * ## Each sound its own switch — #3663
 *
 * Under the master switch, the steady power tone and a workout's block-change
 * notes each have one: the tone is OFF unless the rider turned it on (a
 * continuous sound is the fatiguing kind, #3656 S1), and the block notes are
 * ON. Both are under the SAME key: the reader is field by field, so a value an
 * older build stored reads the two defaults, and no migration is needed. That
 * means a rider who already had sounds on loses the tone until they switch it
 * on, and nothing else they hear changes. An older build reading a value this
 * build wrote ignores the two fields and plays everything, as it always did.
 *
 * #3664's countdown notes are a third, `countdown`, ON by default and read
 * the same way (`!== false`): same key, no migration.
 */

import { writeAudioBus, type BusSetting } from './audio-mix';
import type { PreferenceStorage } from './hud/announce-preference';

export interface CuePreference {
  /** The master switch. `false` until the rider turns it on. */
  readonly enabled: boolean;
  /** 0 to 1, in tenths. Multiplies every level `audio-cues.ts` sets. */
  readonly volume: number;
  /** Silence everything, without losing the volume. */
  readonly muted: boolean;
  /** The steady power tone during a workout. `false` unless the rider turned it on. */
  readonly tone: boolean;
  /** The two notes when a workout block changes. `true` unless the rider turned it off. */
  readonly blockNotes: boolean;
  /** #3664: three short notes before a workout block changes. `true` unless the rider turned it off. */
  readonly countdown: boolean;
}

export const DEFAULT_CUES: CuePreference = {
  enabled: false,
  volume: 0.5,
  muted: false,
  tone: false,
  blockNotes: true,
  countdown: true,
};

/** Namespaced, because the origin is shared. The `v1` is the shape's. */
export const CUES_STORAGE_KEY = 'oyl.cues.v1';

/** A volume as a whole number of tenths, so a slider and a store agree exactly. */
export function steppedVolume(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  if (value < 0 || value > 1) return undefined;
  return Math.round(value * 10) / 10;
}

/** What this device has stored, or the defaults — field by field. Never throws. */
export function readCuePreference(storage: PreferenceStorage | undefined): CuePreference {
  let raw: unknown;
  try {
    const text = storage?.getItem(CUES_STORAGE_KEY) ?? null;
    raw = text === null ? undefined : (JSON.parse(text) as unknown);
  } catch {
    return DEFAULT_CUES;
  }
  if (typeof raw !== 'object' || raw === null) return DEFAULT_CUES;
  const row = raw as Record<string, unknown>;
  return {
    enabled: row['enabled'] === true,
    volume: steppedVolume(row['volume']) ?? DEFAULT_CUES.volume,
    muted: row['muted'] === true,
    tone: row['tone'] === true,
    blockNotes: row['blockNotes'] !== false,
    countdown: row['countdown'] !== false,
  };
}

/**
 * The cue bus a choice stands for — #2055: muted unless the sounds are on and
 * not muted, at the chosen volume. `audio-mix.ts` takes the bus from here the
 * first time, and {@link writeCuePreference} keeps it in step after that.
 */
export function cueBus(preference: CuePreference): BusSetting {
  return { volume: preference.volume, muted: !preference.enabled || preference.muted };
}

/**
 * Keep it, and its bus in `audio-mix.ts` (#2055) — the graph reads the volume
 * and the mute from there. `false` when the device refused, so a screen can say so.
 */
export function writeCuePreference(
  storage: PreferenceStorage | undefined,
  preference: CuePreference,
): boolean {
  if (storage === undefined) return false;
  try {
    storage.setItem(CUES_STORAGE_KEY, JSON.stringify(preference));
  } catch {
    return false;
  }
  return writeAudioBus(storage, 'cues', cueBus(preference));
}
