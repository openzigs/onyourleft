// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4749: the `scene:profile` command, and the town it rides. The rides here
 * are three frames long, so a run fits in a case; what a ride costs is for
 * the command to say on the machine it is run on, and no test holds a time.
 *
 * ⚠️ **No case here profiles in this worker** — #4768. The case that did
 * opened a real profiler session beside Vitest's V8 coverage, and letting it
 * go turned the worker's coverage from exact counts to best effort: under
 * `--coverage` this file read 5 427 branches as covered where 4 164 are, in
 * every `src/` file a frame runs through, and the nightly's table with it.
 * The real profile is `run.mjs` in a process of its own, which is also the
 * command as `package.json` names it; and a session in this worker is
 * refused, so that a case which measures for real here fails by saying so.
 */

import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { headedRoute } from '../../src/game/route-fixtures-testing';

import { main, profiledFrame, rideTown, roadHeading, townAt } from './main';
import {
  DEFAULT_ASKED,
  OWN_TIME_LINE,
  selfTimes,
  SHORTEST_ROAD_METRES,
  USAGE,
  type CpuProfile,
  type Measured,
  type ProfileAsked,
} from './report';

const { NO_SESSION_HERE } = vi.hoisted(() => ({
  NO_SESSION_HERE:
    'a profiler session in a test worker turns its V8 coverage to best effort (#4768): ' +
    'run the command in a process of its own',
}));

vi.mock('node:inspector/promises', () => ({
  Session: class {
    constructor() {
      throw new Error(NO_SESSION_HERE);
    }
  },
}));

const WEB = fileURLToPath(new URL('../..', import.meta.url));

/** What a run of the command left: its exit code and what it printed. */
interface Ran {
  readonly status: number | string | null | undefined;
  readonly stdout: string;
  readonly stderr: string;
}

/** `pnpm run scene:profile -- <args>`, as `package.json` names it, in a process of its own. */
function command(args: readonly string[]): Promise<Ran> {
  const manifest = JSON.parse(readFileSync(join(WEB, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>;
  };
  const [program, ...script] = (manifest.scripts['scene:profile'] ?? '').split(/\s+/);
  if (program !== 'node') throw new Error('scene:profile is no longer a node script');
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [...script, '--', ...args],
      // The child's own kill bound, not a case's: a hung profile is not left running.
      { cwd: WEB, encoding: 'utf8', timeout: 30_000 },
      (error, stdout, stderr) => {
        resolve({ status: error === null ? 0 : error.code, stdout, stderr });
      },
    );
  });
}

/**
 * The real profile: started before the first case, so that it rides beside
 * the cases above the one that waits for it, in a directory of its own.
 */
let profiles: string;
let rode: Promise<Ran>;
beforeAll(() => {
  profiles = mkdtempSync(join(tmpdir(), 'scene-profile-real-'));
  rode = command([
    ...['--heading', '20', '--from', '1500', '--to', '1501', '--step', '0.5'],
    ...['--rides', '2', '--out', profiles],
  ]);
});
afterAll(async () => {
  await rode;
  await rm(profiles, { recursive: true, force: true });
});

/** A measurement that rides nothing: what `main` prints is what is held. */
const canned = (asked: ProfileAsked, heading: number): Promise<Measured> =>
  Promise.resolve({
    heading,
    frames: 3,
    cpuMillisecondsAFrame: Array.from({ length: asked.rides }, () => 2),
    profile: {
      nodes: [
        {
          id: 1,
          callFrame: {
            functionName: 'groundTop',
            scriptId: '7',
            url: 'landform.ts',
            lineNumber: 2_853,
            columnNumber: 9,
          },
        },
      ],
      samples: [1],
      timeDeltas: [600],
    },
  });

describe('the scene profile’s command — #4749', () => {
  it('prints a report for each heading asked, in the order asked, each naming its heading', async () => {
    const lines: string[] = [];
    const code = await main(['--heading', '45,0,20'], {
      print: (line) => lines.push(line),
      measure: canned,
    });
    expect(code).toBe(0);
    expect(lines[0]).toContain('neighbourhoodFixture');
    expect(
      lines.filter((line) => line.startsWith('road ')).map((line) => line.split(',')[0]),
    ).toEqual(['road 45° east of north', 'road due north', 'road 20° east of north']);
    expect(lines.filter((line) => line.includes('groundTop'))).toHaveLength(3);
  });

  it('exits 2 for a command it cannot read, and says how it is used', async () => {
    const lines: string[] = [];
    const said = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const code = await main(['--heading', 'north'], {
        print: (line) => lines.push(line),
        measure: canned,
      });
      expect(code).toBe(2);
      expect(said).toHaveBeenCalledWith(USAGE);
    } finally {
      said.mockRestore();
    }
    expect(lines).toEqual([]);
  });

  it('exits 2 for a road too short to hold the town, where it threw — #4768', async () => {
    const lines: string[] = [];
    const said = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      // The fourth example `main.ts` gave until #4768.
      const code = await main(['--length', '2150', '--from', '1610', '--to', 'end'], {
        print: (line) => lines.push(line),
      });
      expect(code).toBe(2);
      expect(said).toHaveBeenCalledWith(USAGE);
    } finally {
      said.mockRestore();
    }
    expect(lines).toEqual([]);
  });

  it('writes each heading’s profile where `--out` says', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'scene-profile-'));
    try {
      const out = join(directory, 'profiles');
      const code = await main(['--heading', '0,20', '--out', out], {
        print: () => undefined,
        measure: canned,
      });
      expect(code).toBe(0);
      expect((await readdir(out)).sort()).toEqual([
        'scene-heading-0.cpuprofile',
        'scene-heading-20.cpuprofile',
      ]);
      const written = JSON.parse(
        await readFile(join(out, 'scene-heading-20.cpuprofile'), 'utf8'),
      ) as Measured['profile'];
      expect(written.timeDeltas).toEqual([600]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('keeps two rides on one heading as two files, each with its own ride, and says where — #4768', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'scene-profile-'));
    try {
      const lines: string[] = [];
      let ride = 0;
      // Each ride's profile is told apart by its one sample's time.
      const numbered = async (asked: ProfileAsked, heading: number): Promise<Measured> => {
        ride += 1;
        const measured = await canned(asked, heading);
        return { ...measured, profile: { ...measured.profile, timeDeltas: [ride] } };
      };
      const code = await main(['--heading', '20,0,20,20', '--out', directory], {
        print: (line) => lines.push(line),
        measure: numbered,
      });
      expect(code).toBe(0);
      const time = async (file: string): Promise<unknown> =>
        (JSON.parse(await readFile(join(directory, file), 'utf8')) as CpuProfile).timeDeltas;
      expect((await readdir(directory)).sort()).toEqual([
        'scene-heading-0.cpuprofile',
        'scene-heading-20-2.cpuprofile',
        'scene-heading-20-3.cpuprofile',
        'scene-heading-20.cpuprofile',
      ]);
      expect(await time('scene-heading-20.cpuprofile')).toEqual([1]);
      expect(await time('scene-heading-0.cpuprofile')).toEqual([2]);
      expect(await time('scene-heading-20-2.cpuprofile')).toEqual([3]);
      expect(await time('scene-heading-20-3.cpuprofile')).toEqual([4]);
      expect(lines.filter((line) => line.startsWith('profile written to '))).toEqual(
        ['20', '0', '20-2', '20-3'].map(
          (name) => `profile written to ${join(directory, `scene-heading-${name}.cpuprofile`)}`,
        ),
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('names a profile’s file by the heading that was ridden, as the report does — #4768', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'scene-profile-'));
    try {
      // Asked for 20° and 25°, and both rides were on a road at 25°.
      const code = await main(['--heading', '20,25', '--out', directory], {
        print: () => undefined,
        measure: (asked) => canned(asked, 25),
      });
      expect(code).toBe(0);
      expect((await readdir(directory)).sort()).toEqual([
        'scene-heading-25-2.cpuprofile',
        'scene-heading-25.cpuprofile',
      ]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('refuses a profiler session in this worker, which would spoil its coverage — #4768', async () => {
    // No `measure`: the command's own, as far as the session it would open.
    await expect(
      main(['--from', '1500', '--to', '1501', '--step', '0.5'], { print: () => undefined }),
    ).rejects.toThrow(NO_SESSION_HERE);
  });
});

describe('the town the profile rides — #4749', () => {
  // Planned once a heading for every case here: planning is most of a short ride.
  let north: ReturnType<typeof townAt>;
  let turned: ReturnType<typeof townAt>;
  beforeAll(() => {
    north = townAt(0, DEFAULT_ASKED.length);
    turned = townAt(20, DEFAULT_ASKED.length);
  });
  afterAll(() => {
    vi.restoreAllMocks();
  });

  /** The side streets a frame draws from the town's map. */
  const streets = (frame: ReturnType<typeof profiledFrame>): number =>
    frame.sideRoads.filter((road) => road.junction.source === 'street').length;

  it('is the same town on a road turned 20°: its houses planned, its streets drawn, its ground not square to the axes', () => {
    expect(north.town.buildings.plans.length).toBeGreaterThan(100);
    expect(turned.town.buildings.plans.length).toBe(north.town.buildings.plans.length);
    for (const distance of [1_000, 1_500, 2_000]) {
      const was = profiledFrame(north, distance);
      const drawnBefore = streets(was);
      const is = profiledFrame(turned, distance);
      expect(drawnBefore).toBeGreaterThan(50);
      // One street in a hundred either way: which are in reach is decided on cells square to the axes.
      expect(Math.abs(streets(is) - drawnBefore)).toBeLessThanOrEqual(drawnBefore * 0.03);
      // The turned frame's ground runs across both axes, which the north one's does not.
      const { vertices } = is.terrain.mesh;
      const last = (is.terrain.mesh.rows - 1) * (vertices.length / is.terrain.mesh.rows);
      const east = Math.abs((vertices[last] as number) - (vertices[0] as number));
      const northward = Math.abs((vertices[last + 2] as number) - (vertices[2] as number));
      expect(east / northward).toBeCloseTo(Math.tan((20 * Math.PI) / 180), 1);
    }
  });

  it('is ridden a frame at a time, from where it is asked to where it is asked', () => {
    const ride = rideTown(turned, { ...DEFAULT_ASKED, from: 1_500, to: 1_501, step: 0.5 });
    expect(ride()).toBe(3);
    expect(ride()).toBe(3);
  });

  it('is as long as it is asked to be, down to the shortest the command takes, and its heading is read from its road', () => {
    const short = townAt(-30, SHORTEST_ROAD_METRES);
    expect(Math.abs(short.fixture.profile.totalDistance - 2_200)).toBeLessThan(4);
    // The town is all there on it: as many houses as on the 3 km road.
    expect(short.town.buildings.plans.length).toBe(north.town.buildings.plans.length);
    expect(roadHeading(short.fixture.profile)).toBe(-30);
    expect(roadHeading(north.fixture.profile)).toBe(0);
    expect(roadHeading(turned.fixture.profile)).toBe(20);
    expect(roadHeading(headedRoute(500, () => 0, 110.5, { latitude: 20 }))).toBe(110.5);
  });
});

describe('the command as `package.json` names it, in a process of its own — #4768', () => {
  let ran: Ran;
  beforeAll(async () => {
    ran = await rode;
  });

  it('rides and profiles the town for real, saying which way it rode', () => {
    expect(ran.stderr).toBe('');
    expect(ran.status).toBe(0);
    const lines = ran.stdout.trimEnd().split('\n');
    expect(lines[0]).toContain('neighbourhoodFixture');
    expect(lines[1]).toBe(
      'road 20° east of north, 3000 m long; ridden from 1500 m to 1501 m, 3 frames 0.5 m apart, ' +
        '2 rides after one to warm up',
    );
    // Two rides, each with a time that is one.
    const times = (lines[2] ?? '').replace('scene, CPU ms a frame, each ride: ', '').split(' ');
    expect(times).toHaveLength(2);
    for (const each of times) expect(Number(each)).toBeGreaterThan(0);
    expect(lines[3]).toBe(OWN_TIME_LINE);
    // The scene's own functions are what it lists, and the profiler's own call is not among them.
    const listed = lines.slice(4, -1);
    expect(listed.length).toBeGreaterThan(0);
    for (const line of listed) expect(line).toMatch(/^ +\d+\.\d{4} +\d+\.\d % {2}\S/);
    expect(listed.some((line) => line.endsWith('.ts'))).toBe(true);
    expect(ran.stdout).not.toContain('node:inspector');
    expect(lines.at(-1)).toBe(
      `profile written to ${join(profiles, 'scene-heading-20.cpuprofile')}`,
    );
  });

  it('and writes a profile V8 made, whose nodes say which script, line and column each is', async () => {
    expect(await readdir(profiles)).toEqual(['scene-heading-20.cpuprofile']);
    const written = JSON.parse(
      await readFile(join(profiles, 'scene-heading-20.cpuprofile'), 'utf8'),
    ) as CpuProfile;
    expect(written.samples?.length).toBeGreaterThan(10);
    for (const { callFrame } of written.nodes) {
      expect(typeof callFrame.scriptId).toBe('string');
      expect(Number.isInteger(callFrame.lineNumber)).toBe(true);
      expect(Number.isInteger(callFrame.columnNumber)).toBe(true);
    }
    // What the report reads of it: starting the profiler was sampled, and is in no share.
    const { total, times } = selfTimes(written);
    const sampled = (written.timeDeltas ?? []).reduce((sum, each) => sum + each, 0);
    expect(total).toBeGreaterThan(0);
    expect(total).toBeLessThan(sampled);
    expect(times.reduce((sum, each) => sum + each.microseconds, 0)).toBe(total);
  });
});
