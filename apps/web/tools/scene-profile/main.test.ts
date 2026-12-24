// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4749: the `scene:profile` command, and the town it rides. The rides here
 * are three frames long, so a run fits in a case; what a ride costs is for
 * the command to say on the machine it is run on, and no test holds a time.
 */

import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { headedRoute } from '../../src/game/route-fixtures-testing';

import { main, profiledFrame, rideTown, roadHeading, townAt } from './main';
import { DEFAULT_ASKED, USAGE, type Measured, type ProfileAsked } from './report';

/** A measurement that rides nothing: what `main` prints is what is held. */
const canned = (asked: ProfileAsked, heading: number): Promise<Measured> =>
  Promise.resolve({
    heading,
    frames: 3,
    cpuMillisecondsAFrame: Array.from({ length: asked.rides }, () => 2),
    profile: {
      nodes: [{ id: 1, callFrame: { functionName: 'groundTop', url: 'landform.ts' } }],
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

  it('is as long as it is asked to be, and its heading is read from its road', () => {
    const short = townAt(-30, 2_200);
    expect(Math.abs(short.fixture.profile.totalDistance - 2_200)).toBeLessThan(4);
    expect(roadHeading(short.fixture.profile)).toBe(-30);
    expect(roadHeading(north.fixture.profile)).toBe(0);
    expect(roadHeading(turned.fixture.profile)).toBe(20);
    expect(roadHeading(headedRoute(500, () => 0, 110.5, { latitude: 20 }))).toBe(110.5);
  });

  it('and the command rides and profiles it for real, saying which way it rode', async () => {
    const lines: string[] = [];
    const code = await main(
      ['--heading', '20', '--from', '1500', '--to', '1501', '--step', '0.5', '--rides', '2'],
      { print: (line) => lines.push(line) },
    );
    expect(code).toBe(0);
    expect(lines[1]).toBe(
      'road 20° east of north, 3000 m long; ridden from 1500 m to 1501 m, 3 frames 0.5 m apart, ' +
        '2 rides after one to warm up',
    );
    // Two rides, each with a time that is one.
    const times = (lines[2] ?? '').replace('scene, CPU ms a frame, each ride: ', '').split(' ');
    expect(times).toHaveLength(2);
    for (const each of times) expect(Number(each)).toBeGreaterThan(0);
    expect(lines[3]).toBe('own time, ms a frame, and share of the profile:');
  });
});
