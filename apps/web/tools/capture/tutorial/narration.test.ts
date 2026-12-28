// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The voice's sound, from its files to the video's one track — #5009. The model
 * itself is not in this repository, so what speaks here is a stand-in script in
 * its place; how the real one sounds is checked by hand (`docs/demo-video.md`).
 */

import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  filmVoice,
  measureArgs,
  narrationTrack,
  readLoudness,
  readWav,
  soundSeconds,
  voiceMuxArgs,
  wavFile,
  type Sound,
} from './narration';

const tone = (length: number, value = 1000, rate = 100): Sound => ({
  rate,
  samples: new Int16Array(length).fill(value),
});

describe('a line’s file', () => {
  it('reads back as it was written', () => {
    const sound = { rate: 24_000, samples: Int16Array.from([0, 1, -1, 32767, -32768]) };
    expect(readWav(wavFile(sound))).toEqual(sound);
    expect(soundSeconds(tone(250))).toBe(2.5);
  });

  it('is read past a part it does not know, one of an odd size among them', () => {
    const file = wavFile(tone(4));
    const extra = Buffer.from([...Buffer.from('LIST'), 3, 0, 0, 0, 1, 2, 3, 0]);
    const longer = Buffer.concat([file.subarray(0, 36), extra, file.subarray(36)]);
    expect(readWav(longer)).toEqual(tone(4));
  });

  it('is refused where it is stereo, not 16-bit, cut short or no sound at all', () => {
    const stereo = wavFile(tone(4));
    stereo.writeUInt16LE(2, 22);
    expect(() => readWav(stereo)).toThrow(/one channel/u);
    const deep = wavFile(tone(4));
    deep.writeUInt16LE(24, 34);
    expect(() => readWav(deep)).toThrow(/16-bit/u);
    expect(() => readWav(wavFile(tone(4)).subarray(0, 36))).toThrow(/no sound/u);
    expect(() => readWav(Buffer.from('not a sound'))).toThrow(/not a WAV/u);
  });
});

describe('narrationTrack', () => {
  it('puts each line at its own time, with silence between, as long as the video', () => {
    const track = narrationTrack(
      [
        { at: 0.5, sound: tone(100, 7) },
        { at: 2, sound: tone(50, 9) },
      ],
      4,
    );
    expect(track.samples).toHaveLength(400);
    const at = (second: number): number | undefined => track.samples[Math.round(second * 100)];
    expect([at(0.49), at(0.5), at(1.49), at(1.5), at(2), at(2.49), at(2.5)]).toEqual([
      0, 7, 7, 0, 9, 9, 0,
    ]);
  });

  it('refuses lines that meet, one past the end, two rates, and nothing', () => {
    const one = { at: 0, sound: tone(100) };
    expect(() => narrationTrack([one, { at: 0.9, sound: tone(10) }], 4)).toThrow(/no room/u);
    expect(() => narrationTrack([{ ...one, at: 3.5 }], 4)).toThrow(/no room/u);
    expect(() => narrationTrack([one, { at: 2, sound: tone(5, 1, 50) }], 4)).toThrow(/one rate/u);
    expect(() => narrationTrack([], 4)).toThrow(/nothing to say/u);
  });
});

describe('filmVoice', () => {
  const made: string[] = [];
  afterEach(() => {
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  /** A voice's directory whose `python` is Node running `body`, `asked` what it was asked. */
  const home = (body: string): string => {
    const dir = mkdtempSync(join(tmpdir(), 'oyl-voice-test-'));
    made.push(dir);
    mkdirSync(join(dir, '.venv', 'bin'), { recursive: true });
    const python = join(dir, '.venv', 'bin', 'python');
    writeFileSync(
      python,
      `#!${process.execPath}\nconst fs=require('node:fs');const asked=JSON.parse(fs.readFileSync(0,'utf8'));${body}\n`,
    );
    chmodSync(python, 0o755);
    return dir;
  };
  const WAV = wavFile(tone(3, 5)).toString('base64');
  const SAY = `const files=asked.lines.map((line,i)=>{const f=i+'.wav';fs.writeFileSync(asked.out+'/'+f,Buffer.from('${WAV}','base64'));return f});`;

  it('hands the voice its lines and its model, and reads back one sound a line', () => {
    const dir = home(
      `${SAY}if(!asked.model.endsWith('/model'))process.exit(9);process.stdout.write(JSON.stringify({files}))`,
    );
    expect(filmVoice(dir)(['One.', 'Two.'])).toEqual([tone(3, 5), tone(3, 5)]);
  });

  it('stops where the voice fails, with what it said, or leaves a line out', () => {
    const failing = home(`process.stderr.write('the model is not the film’s');process.exit(1)`);
    expect(() => filmVoice(failing)(['One.'])).toThrow(/the model is not the film’s/u);
    const short = home(`${SAY}process.stdout.write(JSON.stringify({files:files.slice(1)}))`);
    expect(() => filmVoice(short)(['One.', 'Two.'])).toThrow(/did not say every line/u);
  });

  it('says what is missing before anything is filmed', () => {
    expect(() => filmVoice(undefined)).toThrow(/OYL_VOICE_HOME must name/u);
    expect(() => filmVoice(join(tmpdir(), 'oyl-no-such-voice'))).toThrow(/no \.venv/u);
  });
});

describe('the voice under the picture', () => {
  const MEASURED = {
    input_i: '-21.75',
    input_tp: '-6.55',
    input_lra: '3.10',
    input_thresh: '-32.36',
    target_offset: '0.23',
  };

  it('reads what ffmpeg measured out of all else it says', () => {
    const said = `Input #0, wav\n[Parsed_loudnorm_3 @ 0x1]\n${JSON.stringify(MEASURED, null, 2)}\n[out#0] done`;
    expect(readLoudness(said)).toEqual(MEASURED);
    expect(() => readLoudness('nothing here')).toThrow(/did not measure/u);
  });

  it('copies the picture, sets the loudness by the measure, and names what the video was made from', () => {
    const args = voiceMuxArgs(
      'in.mp4',
      'in.wav',
      MEASURED,
      { title: 'A check', from: 'On Your Left 1.2.3 (abc)' },
      'out.mp4',
    );
    const after = (option: string): string | undefined => args[args.indexOf(option) + 1];
    expect(after('-c:v')).toBe('copy');
    expect(after('-af')).toContain('loudnorm=I=-16:TP=-1.5');
    expect(after('-af')).toContain('measured_I=-21.75');
    expect(after('-af')).toContain('linear=true');
    // The measure is of the same sound: the tone filters go before both.
    const [tones = ''] = (after('-af') ?? '').split(',loudnorm');
    const measure = measureArgs('in.wav');
    expect(measure[measure.indexOf('-af') + 1]?.startsWith(`${tones},loudnorm`)).toBe(true);
    expect(args).toContain('title=A check');
    expect(args).toContain('comment=On Your Left 1.2.3 (abc)');
    expect(args.at(-1)).toBe('out.mp4');
  });
});
