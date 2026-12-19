// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The ride's sounds, against a port double — #400. Every rule the module holds,
 * asserted as what the port was TOLD, because that is the layer a mute can
 * fail at while a flag says it worked.
 *
 * What none of this can establish: that anything is audible, distinguishable
 * or usable at ride intensity. `docs/validation/0003-screen-reader-and-assistive-technology.md`
 * Part I, with headphones, and its table is empty.
 */

import { describe, expect, it } from 'vitest';

import { RideCues, TONE_CENTRE_HZ, TONE_DEAD_BAND, TONE_FULL_SCALE, toneStep } from './audio-cues';
import { busOf, fakeAudioContext, recordingOutput } from './audio-testing';
import {
  DEFAULT_CUES,
  readCuePreference,
  writeCuePreference,
  type CuePreference,
} from './cue-preference';
import type { PreferenceStorage } from './hud/announce-preference';
import { deviceAudioMix, webAudioOutput } from './web-audio';

/**
 * Every sound on — the master and, since #3663, the tone's own switch, which is
 * off by default. The tests below that are about the tone's rules run with it,
 * unedited, which is #3663's proof that switching the tone on brings them back.
 */
const ON: CuePreference = { ...DEFAULT_CUES, enabled: true, tone: true };
/** The master on and nothing else touched: block notes, and no tone (#3663). */
const MASTER_ONLY: CuePreference = { ...DEFAULT_CUES, enabled: true };

function memoryStore(): PreferenceStorage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

function begun(preference: CuePreference = ON) {
  const output = recordingOutput();
  const cues = new RideCues(output, preference);
  cues.begin();
  return { output, cues };
}

describe('off by default', () => {
  it('makes no call at all for a rider who has set nothing', () => {
    expect(DEFAULT_CUES.enabled).toBe(false);
    const { output, cues } = begun(DEFAULT_CUES);
    cues.tone({ watts: 200, target: 200 });
    cues.cue('interval');
    cues.cue('distance');
    cues.end();
    expect(output.calls).toEqual([]);
  });
});

describe('no audio without a gesture', () => {
  it('does not resume, start or play anything before begin()', () => {
    const output = recordingOutput();
    const cues = new RideCues(output, ON);
    for (let second = 0; second < 30; second += 1) {
      cues.tone({ watts: 150 + second, target: 200 });
    }
    cues.cue('interval');
    expect(output.calls).toEqual([]);
  });

  it('resumes the context in begin(), which is the only path to it', () => {
    const { output } = begun();
    expect(output.calls).toEqual([{ kind: 'resume' }]);
  });
});

describe('the mute actually silences — the wrong-layer test', () => {
  it('stops the tone, then makes ZERO oscillator starts and ZERO gain changes', () => {
    const { output, cues } = begun();
    cues.tone({ watts: 200, target: 200 });
    expect(output.count('startTone')).toBe(1);

    cues.set({ ...ON, muted: true });
    expect(output.count('stopTone')).toBe(1);
    const before = output.calls.length;
    for (let second = 0; second < 60; second += 1) {
      cues.tone({ watts: 100 + second * 5, target: 200 });
      cues.cue('interval');
      cues.cue('distance');
    }
    expect(output.calls.slice(before)).toEqual([]);
    expect(output.sounding).toBe(0);
  });

  it('sounds again once unmuted', () => {
    const { output, cues } = begun({ ...ON, muted: true });
    cues.tone({ watts: 200, target: 200 });
    expect(output.count('startTone')).toBe(0);
    cues.set(ON);
    cues.tone({ watts: 200, target: 200 });
    expect(output.count('startTone')).toBe(1);
  });
});

describe('a volume independent of the system’s', () => {
  it('is the cue bus’s gain, moved mid-ride without restarting the tone — #2055', () => {
    const store = memoryStore();
    writeCuePreference(store, { ...ON, volume: 1 });
    const fake = fakeAudioContext();
    const output = webAudioOutput(
      () => fake.context,
      deviceAudioMix(() => store),
    );
    const cues = new RideCues(output, readCuePreference(store));
    cues.begin();
    cues.tone({ watts: 200, target: 200 });
    const bus = busOf(fake, output, 'interval');
    const made = fake.oscillators.length;
    expect(bus.gain.value).toBe(1);

    // What the ride's own slider does, in its one press.
    const quieter = { ...ON, volume: 0.2 };
    writeCuePreference(store, quieter);
    cues.set(quieter);
    cues.begin();
    expect(bus.gain.value).toBe(0.2);
    // The tone was not restarted, and the same reading moves nothing.
    cues.tone({ watts: 200, target: 200 });
    expect(fake.oscillators).toHaveLength(made);
  });

  it('plays at the full level whatever the volume, so the bus’s gain is not squared', () => {
    const levels = (volume: number) => {
      const { output, cues } = begun({ ...ON, volume });
      cues.tone({ watts: 200, target: 200 });
      cues.cue('interval');
      return output.calls.flatMap((call) => ('gain' in call ? [call.gain] : []));
    };
    expect(levels(0.2)).toEqual(levels(1));
    expect(levels(1)).toHaveLength(2);
  });
});

describe('a dropped sensor is silence, never a floor tone', () => {
  it('stops the tone for a missing reading, and never sounds the lowest pitch', () => {
    const { output, cues } = begun();
    cues.tone({ watts: 200, target: 200 });
    cues.tone({ watts: undefined, target: 200 });
    cues.tone({ watts: Number.NaN, target: 200 });
    expect(output.count('stopTone')).toBe(1);
    expect(output.sounding).toBe(0);
    const lowest = TONE_CENTRE_HZ / 2;
    const pitches = output.calls.flatMap((call) =>
      call.kind === 'startTone' || call.kind === 'setTone' ? [call.hz] : [],
    );
    expect(pitches.every((hz) => hz > lowest + 1)).toBe(true);
  });

  it('is silent with no target — a gradient ride has none to be off', () => {
    const { output, cues } = begun();
    cues.tone({ watts: 200, target: undefined });
    cues.tone({ watts: 200, target: 0 });
    expect(output.count('startTone')).toBe(0);
  });
});

describe('a tone stops when the ride does', () => {
  it('is told to stop at end(), and a second ride does not layer a second tone', () => {
    const { output, cues } = begun();
    cues.tone({ watts: 180, target: 200 });
    cues.end();
    expect(output.count('stopTone')).toBe(1);
    expect(output.sounding).toBe(0);

    // After end() nothing sounds until the next press.
    cues.tone({ watts: 180, target: 200 });
    expect(output.count('startTone')).toBe(1);

    cues.begin();
    cues.tone({ watts: 180, target: 200 });
    cues.begin();
    cues.tone({ watts: 190, target: 200 });
    expect(output.mostSounding).toBe(1);
  });
});

describe('the pitch', () => {
  it('is steady inside the dead band, higher over the target, lower under it', () => {
    expect(toneStep(200 * (1 + TONE_DEAD_BAND * 0.99), 200)).toBe(0);
    expect(toneStep(200 * (1 - TONE_DEAD_BAND * 0.99), 200)).toBe(0);
    expect(toneStep(230, 200)).toBeGreaterThan(0);
    expect(toneStep(170, 200)).toBeLessThan(0);
  });

  it('is an octave at full scale and moves no further', () => {
    expect(toneStep(200 * (1 + TONE_FULL_SCALE), 200)).toBe(12);
    expect(toneStep(1000, 200)).toBe(12);
    expect(toneStep(200 * (1 - TONE_FULL_SCALE), 200)).toBe(-12);
    expect(toneStep(0, 200)).toBe(-12);
  });

  it('tells the port only when the pitch a rider could hear changes', () => {
    const { output, cues } = begun();
    for (let frame = 0; frame < 60; frame += 1) {
      cues.tone({ watts: 200 + (frame % 3), target: 200 });
    }
    expect(output.count('startTone')).toBe(1);
    expect(output.count('setTone')).toBe(0);
    cues.tone({ watts: 240, target: 200 });
    expect(output.count('setTone')).toBe(1);
    const last = output.calls.at(-1);
    expect(last?.kind === 'setTone' ? last.hz : 0).toBeGreaterThan(TONE_CENTRE_HZ);
  });
});

describe('each sound’s own switch — #3663', () => {
  it('makes no tone call at all with the master on and the tone left off', () => {
    expect(DEFAULT_CUES.tone).toBe(false);
    const { output, cues } = begun(MASTER_ONLY);
    for (let second = 0; second < 60; second += 1) {
      cues.tone({ watts: 150 + second * 2, target: 200 });
    }
    expect(output.count('startTone')).toBe(0);
    expect(output.count('setTone')).toBe(0);
    expect(output.calls).toEqual([{ kind: 'resume' }]);
  });

  it('stops a sounding tone at once when the tone is switched off, with no new reading', () => {
    const { output, cues } = begun();
    cues.tone({ watts: 200, target: 200 });
    expect(output.sounding).toBe(1);
    cues.set({ ...ON, tone: false });
    expect(output.count('stopTone')).toBe(1);
    expect(output.sounding).toBe(0);
    // …and the same reading does not start it again.
    cues.tone({ watts: 200, target: 200 });
    expect(output.count('startTone')).toBe(1);
  });

  it('plays the block notes by default, and with them off silences only those', () => {
    expect(DEFAULT_CUES.blockNotes).toBe(true);
    const on = begun(MASTER_ONLY);
    on.cues.cue('interval');
    expect(on.output.calls.filter((call) => call.kind === 'playCue')).toEqual([
      expect.objectContaining({ cue: 'interval' }),
    ]);

    const { output, cues } = begun({ ...ON, blockNotes: false });
    cues.cue('interval');
    cues.cue('distance');
    cues.cue('group-your-pull');
    cues.cue('group-correction');
    expect(output.calls.flatMap((call) => (call.kind === 'playCue' ? [call.cue] : []))).toEqual([
      'distance',
      'group-your-pull',
      'group-correction',
    ]);
  });

  it('plays the countdown note with its switch on and not off; the block notes’ switch is another — #3664', () => {
    const played = (preference: CuePreference): readonly string[] => {
      const { output, cues } = begun(preference);
      cues.cue('countdown');
      cues.cue('interval');
      return output.calls.flatMap((call) => (call.kind === 'playCue' ? [call.cue] : []));
    };
    expect(DEFAULT_CUES.countdown).toBe(true);
    expect(played({ ...MASTER_ONLY, countdown: true })).toEqual(['countdown', 'interval']);
    expect(played({ ...MASTER_ONLY, countdown: false })).toEqual(['interval']);
    // The block notes off do not silence the countdown, nor the reverse.
    expect(played({ ...MASTER_ONLY, blockNotes: false })).toEqual(['countdown']);
    expect(played({ ...MASTER_ONLY, blockNotes: false, countdown: false })).toEqual([]);
    // Under the master and the mute like every cue.
    expect(played({ ...DEFAULT_CUES, countdown: true })).toEqual([]);
    expect(played({ ...MASTER_ONLY, muted: true })).toEqual([]);
  });

  it('gates neither the distance note nor a group ride cue on the tone’s switch', () => {
    const { output, cues } = begun({ ...MASTER_ONLY, tone: false, blockNotes: false });
    cues.cue('distance');
    cues.cue('group-next-up');
    expect(output.count('playCue')).toBe(2);
  });

  it('plays neither new sound with the master off, whatever their own switches say', () => {
    const { output, cues } = begun({ ...DEFAULT_CUES, tone: true, blockNotes: true });
    cues.tone({ watts: 200, target: 200 });
    cues.cue('interval');
    expect(output.calls).toEqual([]);
  });
});
