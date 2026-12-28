// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The film's voice, and the one sound track a tutorial has — #5009.
 *
 * Every line is spoken before a frame is filmed, because the plan is made from
 * how long each takes (`tutorial-plan.ts`). `voice/narrate.py` does the
 * speaking, in an environment of its own that is not part of this repository:
 * the model is 325 MB, and none of it is a dependency of anything that ships.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The environment variable that says where the voice is: a directory with `.venv/` and `model/`. */
export const VOICE_HOME = 'OYL_VOICE_HOME';

const NARRATE = fileURLToPath(new URL('./voice/narrate.py', import.meta.url));

/** Sound, mono. */
export interface Sound {
  readonly rate: number;
  readonly samples: Int16Array;
}

/** Speaks lines: the film's voice, or a check's stand-in. */
export type Speak = (lines: readonly string[]) => readonly Sound[];

/** How long `sound` lasts. */
export function soundSeconds(sound: Sound): number {
  return sound.samples.length / sound.rate;
}

/** A mono 16-bit WAV file's sound; throws on any other kind. */
export function readWav(file: Buffer): Sound {
  if (file.toString('latin1', 0, 4) !== 'RIFF' || file.toString('latin1', 8, 12) !== 'WAVE') {
    throw new Error('tutorial: a line is not a WAV file');
  }
  let rate: number | undefined;
  for (let at = 12; at + 8 <= file.length;) {
    const kind = file.toString('latin1', at, at + 4);
    const size = file.readUInt32LE(at + 4);
    const body = at + 8;
    if (kind === 'fmt ') {
      const [coding, channels, bits] = [
        file.readUInt16LE(body),
        file.readUInt16LE(body + 2),
        file.readUInt16LE(body + 14),
      ];
      if (coding !== 1 || channels !== 1 || bits !== 16) {
        throw new Error('tutorial: a line is not one channel of 16-bit sound');
      }
      rate = file.readUInt32LE(body + 4);
    }
    if (kind === 'data' && rate !== undefined) {
      const samples = new Int16Array(Math.floor(Math.min(size, file.length - body) / 2));
      for (let index = 0; index < samples.length; index += 1) {
        samples[index] = file.readInt16LE(body + index * 2);
      }
      return { rate, samples };
    }
    // A chunk of an odd size is followed by a byte of nothing.
    at = body + size + (size % 2);
  }
  throw new Error('tutorial: a line’s file has no sound in it');
}

/** `sound` as a WAV file. */
export function wavFile(sound: Sound): Buffer {
  const bytes = sound.samples.length * 2;
  const file = Buffer.alloc(44 + bytes);
  file.write('RIFF', 0, 'latin1');
  file.writeUInt32LE(36 + bytes, 4);
  file.write('WAVEfmt ', 8, 'latin1');
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(1, 22);
  file.writeUInt32LE(sound.rate, 24);
  file.writeUInt32LE(sound.rate * 2, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write('data', 36, 'latin1');
  file.writeUInt32LE(bytes, 40);
  sound.samples.forEach((sample, index) => file.writeInt16LE(sample, 44 + index * 2));
  return file;
}

/**
 * The whole video's sound: silence `seconds` long with each line in it at its
 * own time. Throws where two lines meet or one runs past the end, which a plan
 * made from the same lines never does.
 */
export function narrationTrack(
  lines: readonly { readonly at: number; readonly sound: Sound }[],
  seconds: number,
): Sound {
  const rate = lines[0]?.sound.rate;
  if (rate === undefined) throw new Error('tutorial: there is nothing to say');
  const samples = new Int16Array(Math.round(seconds * rate));
  let free = 0;
  for (const { at, sound } of lines) {
    const from = Math.round(at * rate);
    if (sound.rate !== rate) throw new Error('tutorial: the lines are not all of one rate');
    if (from < free || from + sound.samples.length > samples.length) {
      throw new Error(`tutorial: the line at ${at.toFixed(2)} s has no room in the video`);
    }
    samples.set(sound.samples, from);
    free = from + sound.samples.length;
  }
  return { rate, samples };
}

/** The film's voice, from the directory `home`; throws with what is missing. */
export function filmVoice(home: string | undefined): Speak {
  if (home === undefined || home === '') {
    throw new Error(
      `tutorial: ${VOICE_HOME} must name the voice’s directory (docs/demo-video.md, “The voice”)`,
    );
  }
  const python = join(home, '.venv', 'bin', 'python');
  if (!existsSync(python)) {
    throw new Error(`tutorial: the voice’s directory (${VOICE_HOME}) has no .venv/bin/python`);
  }
  return (lines) => {
    const out = mkdtempSync(join(tmpdir(), 'oyl-voice-'));
    try {
      const run = spawnSync(python, [NARRATE], {
        input: JSON.stringify({ model: join(home, 'model'), out, lines }),
        encoding: 'utf8',
        // The voice's directory is only read.
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
      });
      if (run.error !== undefined || run.status !== 0) {
        throw new Error(
          `tutorial: the voice failed: ${String(run.error ?? run.stderr.trim().slice(-2000))}`,
        );
      }
      const { files } = JSON.parse(run.stdout) as { readonly files: readonly string[] };
      if (files.length !== lines.length) {
        throw new Error('tutorial: the voice did not say every line');
      }
      return files.map((file) => readWav(readFileSync(join(out, file))));
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  };
}

/**
 * The voice's tone, as the film was mixed: no rumble, a little warmer, a little
 * less hard. Then as loud as the web's videos are: −16 LUFS, peaks under
 * −1.5 dB.
 */
const TONE = 'highpass=f=75,equalizer=f=220:t=q:w=1:g=1.5,equalizer=f=3400:t=q:w=1.4:g=-1.5';
const LOUDNESS = 'loudnorm=I=-16:TP=-1.5:LRA=11';

/** What `ffmpeg` measured of the track. */
export interface Loudness {
  readonly input_i: string;
  readonly input_tp: string;
  readonly input_lra: string;
  readonly input_thresh: string;
  readonly target_offset: string;
}

/** `ffmpeg`'s arguments to measure `track`, the first of the two passes. */
export function measureArgs(track: string): string[] {
  return [
    '-hide_banner',
    '-nostats',
    '-i',
    track,
    '-af',
    `${TONE},${LOUDNESS}:print_format=json`,
    '-f',
    'null',
    '-',
  ];
}

/** What a run of {@link measureArgs} said, from its standard error. */
export function readLoudness(stderr: string): Loudness {
  const said = /\{[^{}]*"input_i"[^{}]*\}/u.exec(stderr);
  if (said === null) throw new Error('tutorial: ffmpeg did not measure the voice');
  return JSON.parse(said[0]) as Loudness;
}

/**
 * `ffmpeg`'s arguments to put `track` under the silent `video` as `out`: the
 * picture copied as it was encoded, the voice brought to its loudness in one
 * step (`linear`), so the pauses are not turned up between lines, and `made`,
 * what the video was made from, in the file's own comment.
 */
export function voiceMuxArgs(
  video: string,
  track: string,
  measured: Loudness,
  made: { readonly title: string; readonly from: string },
  out: string,
): string[] {
  const level =
    `${LOUDNESS}:measured_I=${measured.input_i}:measured_TP=${measured.input_tp}` +
    `:measured_LRA=${measured.input_lra}:measured_thresh=${measured.input_thresh}` +
    `:offset=${measured.target_offset}:linear=true`;
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-i',
    video,
    '-i',
    track,
    '-map',
    '0:v',
    '-map',
    '1:a',
    '-c:v',
    'copy',
    '-af',
    `${TONE},${level},aresample=48000`,
    '-c:a',
    'aac',
    '-b:a',
    '160k',
    '-ac',
    '2',
    '-movflags',
    '+faststart',
    '-map_metadata',
    '-1',
    '-metadata',
    `title=${made.title}`,
    '-metadata',
    `comment=${made.from}`,
    out,
  ];
}

/** Put `track` under `video` as `out`; throws when `ffmpeg` fails. */
export function muxVoice(
  ffmpeg: string,
  video: string,
  track: string,
  made: { readonly title: string; readonly from: string },
  out: string,
): void {
  const run = (args: readonly string[]): string => {
    const ran = spawnSync(ffmpeg, args, { encoding: 'utf8' });
    if (ran.error !== undefined || ran.status !== 0) {
      throw new Error(`tutorial: mixing the voice failed: ${String(ran.error ?? ran.stderr)}`);
    }
    return ran.stderr;
  };
  run(voiceMuxArgs(video, track, readLoudness(run(measureArgs(track))), made, out));
}
