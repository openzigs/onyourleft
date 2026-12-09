// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The games' sounds on the game bus — #3012, read off the GRAPH
 * `web-audio.ts` builds over a fake context (`audio-testing.ts`), never off a
 * mock of `playCue`: each sound's notes are found by what they connect to.
 *
 * The owner's ruling of 2026-11-29 on #3012's pull request: on by default in a
 * round, not tied to *Menu sounds* (the effects bus), and muted by the ride's
 * *Mute sounds*.
 */

import { describe, expect, it } from 'vitest';

import type { AudioMix } from './audio-mix';
import type { GameEffectName } from './audio-port';
import {
  busOf,
  fakeAudioContext,
  musicPath,
  recordingOutput,
  type FakeAudio,
} from './audio-testing';
import { DEFAULT_CUES, type CuePreference } from './cue-preference';
import { GAME_EFFECT_LEVEL, GameEffects } from './game-effects';
import { webAudioOutput } from './web-audio';

const EVERY_EFFECT: readonly GameEffectName[] = [
  'delivery-throw',
  'delivery-delivered',
  'delivery-missed',
  'delivery-crash',
  'hazard-dog',
  'hazard-car',
  'hazard-rider',
  'car-engine',
];

/**
 * A device's mix as it stands unless a rider changed it: the effects bus (Menu
 * sounds) and the cue bus (the ride's cues) both muted, the music at 0.4.
 */
function mixWith(masterMuted = false): () => AudioMix {
  return () => ({
    masterMuted,
    music: { volume: 0.4, muted: false },
    effects: { volume: 0.5, muted: true },
    cues: { volume: 0.6, muted: true },
  });
}

/** The gains `name`'s notes were made with, played through `effects`, and each one's bus. */
function played(fake: FakeAudio, effects: GameEffects, name: GameEffectName) {
  const before = fake.gains.length;
  effects.play(name);
  return fake.gains.slice(before).map((note) => note.outputs);
}

const notMuted = (): boolean => false;

describe('the games’ sounds — #3012', () => {
  it('plays every one by default, on its own bus into the master, with Menu sounds and the ride’s cues off', () => {
    const fake = fakeAudioContext();
    const mix = mixWith();
    const output = webAudioOutput(() => fake.context, mix);
    const effects = new GameEffects(output, DEFAULT_CUES, notMuted);
    effects.begin();
    const effectsBus = busOf(fake, output, 'select');
    const cueBus = busOf(fake, output, 'interval');
    const { master } = musicPath(fake);
    const gameBus = busOf(fake, output, 'delivery-throw');
    expect(gameBus).not.toBe(effectsBus);
    expect(gameBus).not.toBe(cueBus);
    expect(gameBus.outputs).toStrictEqual([master]);
    // Heard: the bus stands at 1, where the effects and the cue buses are at nought.
    expect(gameBus.gain.value).toBe(1);
    expect(effectsBus.gain.value).toBe(0);
    expect(cueBus.gain.value).toBe(0);
    for (const name of EVERY_EFFECT) {
      const buses = played(fake, effects, name);
      expect(buses.length, name).toBeGreaterThan(0);
      for (const bus of buses) expect(bus, name).toStrictEqual([gameBus]);
    }
  });

  it('plays each at one level times the ride’s Sound volume, applied once', () => {
    const output = recordingOutput();
    const effects = new GameEffects(output, { ...DEFAULT_CUES, volume: 0.3 }, notMuted);
    effects.begin();
    for (const name of EVERY_EFFECT) effects.play(name);
    const cues = output.calls.filter((call) => call.kind === 'playCue');
    expect(cues.map((call) => call.cue)).toStrictEqual(EVERY_EFFECT);
    for (const call of cues) expect(call.gain).toBeCloseTo(GAME_EFFECT_LEVEL * 0.3, 10);
  });

  it('is muted by the ride’s Mute sounds mid-ride, and heard again when it is pressed off', () => {
    const output = recordingOutput();
    const effects = new GameEffects(output, DEFAULT_CUES, notMuted);
    effects.begin();
    effects.play('delivery-throw');
    const muted: CuePreference = { ...DEFAULT_CUES, muted: true };
    effects.set(muted);
    effects.play('delivery-crash');
    effects.set({ ...muted, muted: false });
    effects.begin();
    effects.play('delivery-delivered');
    const cues = output.calls.flatMap((call) => (call.kind === 'playCue' ? [call.cue] : []));
    expect(cues).toStrictEqual(['delivery-throw', 'delivery-delivered']);
  });

  it('is silenced by the master, the header’s Mute all sound, with nothing else moved', () => {
    const fake = fakeAudioContext();
    let masterMuted = false;
    const mix = (): AudioMix => mixWith(masterMuted)();
    const output = webAudioOutput(() => fake.context, mix);
    const effects = new GameEffects(output, DEFAULT_CUES, () => masterMuted);
    effects.begin();
    const gameBus = busOf(fake, output, 'delivery-crash');
    const { master } = musicPath(fake);
    expect(master.gain.value).toBe(1);
    masterMuted = true;
    output.applyMix();
    expect(master.gain.value).toBe(0);
    expect(gameBus.gain.value).toBe(1);
  });

  it('resumes nothing and plays nothing where Mute sounds or the master are muted at the press', () => {
    for (const [preference, master] of [
      [{ ...DEFAULT_CUES, muted: true }, false],
      [DEFAULT_CUES, true],
    ] as const) {
      const output = recordingOutput();
      const effects = new GameEffects(output, preference, () => master);
      effects.begin();
      for (const name of EVERY_EFFECT) effects.play(name);
      effects.release();
      expect(output.calls).toStrictEqual([]);
    }
  });

  it('plays nothing before the press or after the ride, and lets the audio go only on a release', () => {
    const output = recordingOutput();
    const effects = new GameEffects(output, DEFAULT_CUES, notMuted);
    effects.play('delivery-throw');
    expect(output.calls).toStrictEqual([]);
    effects.begin();
    effects.end();
    effects.play('delivery-throw');
    expect(output.calls.map((call) => call.kind)).toStrictEqual(['resume']);
    effects.begin();
    effects.release();
    effects.play('delivery-throw');
    expect(output.calls.map((call) => call.kind)).toStrictEqual(['resume', 'resume', 'suspend']);
  });
});
