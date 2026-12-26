// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4951: what a render says when its encoder, or its drawing, fails. The
 * encoder here is Node, told to end as an `ffmpeg` does that has no room left.
 */

import { describe, expect, it } from 'vitest';

import { encodeInto, startEncoder, type Encoder } from './render-video';

/** More than a pipe holds: the write waits for the encoder to read. */
const FRAME = Buffer.alloc(4_000_000);

const encoder = (script: string): Encoder => startEncoder(process.execPath, ['-e', script]);

/** Ends once it has read a little, as a full disk ends `ffmpeg`. */
const FULL =
  "process.stdin.once('data', () => { console.error('No space left on device'); process.exit(3); })";

describe('an encoder that dies — #4951', () => {
  it('ends the frame that waits for it, with its own reason', async () => {
    await expect(encoder(FULL).write(FRAME)).rejects.toThrow(/exited 3: No space left on device/u);
  });

  it('ends every frame after it, and one that ended well but early too', async () => {
    for (const [script, reason] of [
      [FULL, /No space left/u],
      ["process.stdin.once('data', () => process.exit(0))", /ended before the last frame/u],
    ] as const) {
      const dead = encoder(script);
      await expect(dead.write(FRAME)).rejects.toThrow(reason);
      await expect(dead.write(Buffer.alloc(1))).rejects.toThrow(reason);
    }
  });

  it('takes every frame while it lives, waited for or not — the control', async () => {
    const reading = encoder('process.stdin.resume()');
    for (const frame of [FRAME, Buffer.alloc(1), FRAME]) await reading.write(frame);
    await expect(reading.end()).resolves.toBeUndefined();
  });
});

describe('what a render that stopped says — #4951', () => {
  const failing = (): Encoder & { ended: number } => ({
    ended: 0,
    write: () => Promise.resolve(),
    end() {
      this.ended += 1;
      return Promise.reject(new Error('ffmpeg exited 1: no frames'));
    },
  });

  it('is why the drawing stopped, not what the encoder made of it, and the encoder is ended', async () => {
    const into = failing();
    const drawing = encodeInto(into, () => Promise.reject(new Error('frame 0: in the ground')));
    await expect(drawing).rejects.toThrow('frame 0: in the ground');
    expect(into.ended).toBe(1);
  });

  it('is the encoder’s reason where the drawing finished', async () => {
    const into = failing();
    await expect(encodeInto(into, () => Promise.resolve())).rejects.toThrow('no frames');
    expect(into.ended).toBe(1);
  });
});
