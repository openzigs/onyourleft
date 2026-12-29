// SPDX-License-Identifier: AGPL-3.0-or-later

import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { clipArgs, CLIPS, filmFootage } from './footage';
import { sheetArgs } from './sheet';
import { SHAPES } from './tutorial-args';

const WANTED = { clip: 'hello', frames: 3 } as const;

describe('cutting the host from the film’s footage — #5010', () => {
  let home = '';
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'oyl-footage-test-'));
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });

  /** A stand-in for `ffmpeg` that writes `frames` pictures where it is told to, and says where in `asked`. */
  const cutter = (frames: number): string => {
    const program = join(home, 'cut.sh');
    writeFileSync(
      program,
      `#!/bin/sh
for out; do :; done
echo "$out" > "${home}/asked"
i=0
while [ $i -lt ${String(frames)} ]; do printf "frame $i" > "$(printf "$out" $i)"; i=$((i + 1)); done
`,
    );
    chmodSync(program, 0o755);
    return program;
  };

  it('hands over each frame by its number, and leaves nothing behind', () => {
    writeFileSync(join(home, CLIPS.hello.file), 'footage');
    const before = readdirSync(tmpdir()).filter((name) => name.startsWith('oyl-footage-'));
    const { frame, close } = filmFootage(home, cutter(3))([WANTED], 30, SHAPES.tablet);
    expect(frame('hello', 0).toString()).toBe('frame 0');
    expect(frame('hello', 2).toString()).toBe('frame 2');
    close();
    expect(readdirSync(tmpdir()).filter((name) => name.startsWith('oyl-footage-'))).toEqual(before);
    expect(existsSync(join(home, CLIPS.hello.file))).toBe(true);
  });

  it('refuses a clip shorter than its scene', () => {
    writeFileSync(join(home, CLIPS.hello.file), 'footage');
    expect(() => filmFootage(home, cutter(2))([WANTED], 30, SHAPES.tablet)).toThrow(
      /hello is too short: 2 frames of 3/u,
    );
  });

  it('says what is missing', () => {
    expect(() => filmFootage(undefined)([WANTED], 30, SHAPES.tablet)).toThrow(/OYL_FOOTAGE_HOME/u);
    expect(() => filmFootage(home)([WANTED], 30, SHAPES.tablet)).toThrow(/has no hello\.mov/u);
  });

  it('fills either shape from the finished part of the footage, in its own colours', () => {
    const filter = (shape: keyof typeof SHAPES): string => {
      const args = clipArgs('in.mov', WANTED, 30, SHAPES[shape], 'out');
      return args[args.indexOf('-vf') + 1] ?? '';
    };
    expect(filter('tablet')).toContain('crop=w=ih*0.7444*1920/1080:h=ih*0.7444');
    expect(filter('phone')).toContain('crop=w=ih*0.7444*1080/1920:h=ih*0.7444');
    expect(filter('phone')).toContain('scale=1080:1920');
    expect(filter('tablet')).toContain('in_color_matrix=bt709');
  });
});

describe('the contact sheet', () => {
  it('has each frame it is given, four across', () => {
    const args = sheetArgs('in.mp4', [0, 7, 9, 12, 30], SHAPES.tablet, 'out.jpg').join(' ');
    expect(args).toContain("select='eq(n,0)+eq(n,7)+eq(n,9)+eq(n,12)+eq(n,30)'");
    expect(args).toContain('tile=4x2');
    expect(sheetArgs('in.mp4', [3], SHAPES.phone, 'out.jpg').join(' ')).toContain('tile=1x1');
  });
});
