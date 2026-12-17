// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The preset authoring script's wiring — #4335, ADR 0112 D-10.1: which
 * streets `main` asks the archive for, whether it draws a loop when asked,
 * and that the street reader keeps a tunnel for a preset and ramps it. The
 * archive, 3DEP and the data directory are stand-ins (`AuthorIo`), over a
 * synthetic loop at the frame's origin: no coordinate of a real road.
 */

import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  METRES_PER_DEGREE_LATITUDE,
  type Box,
  type CorridorFrame,
  type DecodedPathFeature,
  type StreetFeature,
  type StreetGrade,
} from '@onyourleft/map-features';

import { fixtureClimbFile } from '../../src/game/presets/fixture-testing';
import { distancesAlong, parsePresetFile } from '../../src/game/presets/preset-file';
import {
  CIRCUIT_READING,
  geographic,
  pedestrianWaysOf,
  streetsOf,
  TRUNK_WEIGHT,
  type StreetReading,
} from '../circuits/author-circuit';
import { bridgeHeights, type LocalPoint } from '../circuits/loop';
import { ARTEFACT_EXCESS, removeArtefacts, steepestExcess } from './artefacts';
import {
  drawPreset,
  main,
  PRESET_READING,
  WRITTEN_STEP_METRES,
  writtenHeights,
  type AuthorIo,
  type DrawnPreset,
} from './author-preset';

const FRAME: CorridorFrame = { latitude: 0, longitude: 0 };
const BOX: Box = { minX: -10_000, minZ: -10_000, maxX: 10_000, maxZ: 10_000 };

function street(
  grade: StreetGrade,
  points: readonly LocalPoint[],
  kind = 'minor_road',
  kindDetail = 'residential',
): StreetFeature {
  return {
    kind,
    kindDetail,
    grade,
    line: new Float32Array(points.flatMap((point) => [point.x, point.z])),
  };
}

/**
 * A loop of 2400 by 400 m. Out along z = 0, the middle 1200 m is a tunnel of
 * two edges, from x = 600 to 1800, under a hill whose bare earth is 300 m;
 * everywhere else the ground is 100 m.
 */
const TILE: readonly StreetFeature[] = [
  street('ground', [
    { x: 0, z: 0 },
    { x: 600, z: 0 },
  ]),
  street('tunnel', [
    { x: 600, z: 0 },
    { x: 1200, z: 0 },
    { x: 1800, z: 0 },
  ]),
  street('ground', [
    { x: 1800, z: 0 },
    { x: 2400, z: 0 },
    { x: 2400, z: 400 },
    { x: 0, z: 400 },
    { x: 0, z: 0 },
  ]),
];
const LOOP_METRES = 2 * 2400 + 2 * 400;

/** The start, a stop inside the tunnel, and the far corner. */
const STOPS: readonly LocalPoint[] = [
  { x: 0, z: 0 },
  { x: 1200, z: 0 },
  { x: 2400, z: 400 },
];

function localOf(place: { readonly latitude: number; readonly longitude: number }): LocalPoint {
  // The frame is at the equator, where a degree of longitude is a degree of latitude.
  return {
    x: -(place.longitude - FRAME.longitude) * METRES_PER_DEGREE_LATITUDE,
    z: (place.latitude - FRAME.latitude) * METRES_PER_DEGREE_LATITUDE,
  };
}

/** The bare earth: the hill over the tunnel, and 100 m everywhere else. */
function bareEarth(point: LocalPoint): number {
  return Math.abs(point.z) < 1 && point.x > 601 && point.x < 1799 ? 300 : 100;
}

function argument(point: LocalPoint): string {
  const place = geographic(FRAME, point);
  return `${String(place.latitude)},${String(place.longitude)}`;
}

describe('streetsOf, the street reader’s one tile — #4335, D-10.1', () => {
  it('keeps a tunnel for a preset, as a deck, and leaves it out for a circuit', () => {
    const tunnel = [TILE[1] as StreetFeature];
    expect(streetsOf(tunnel, BOX, PRESET_READING).map((line) => line.bridge)).toStrictEqual([true]);
    expect(streetsOf(tunnel, BOX, CIRCUIT_READING)).toStrictEqual([]);
  });

  it('keeps a bridge as a deck and a street at grade as ground, whichever the reading', () => {
    for (const reading of [PRESET_READING, CIRCUIT_READING]) {
      const lines = streetsOf([street('bridge', STOPS), street('ground', STOPS)], BOX, reading);
      expect(lines.map((line) => line.bridge)).toStrictEqual([true, false]);
    }
  });

  it('rides a trunk road for a preset only', () => {
    const trunk = [street('ground', STOPS, 'major_road', 'trunk')];
    expect(streetsOf(trunk, BOX, PRESET_READING).map((line) => line.weight)).toStrictEqual([
      TRUNK_WEIGHT,
    ]);
    expect(streetsOf(trunk, BOX, CIRCUIT_READING)).toStrictEqual([]);
  });

  it('rides a pedestrian way only when asked, with its bridge and tunnel as decks — #4343', () => {
    const way = (kindDetail: string, grade?: StreetGrade): DecodedPathFeature => ({
      kind: 'path',
      kindDetail,
      ...(grade === undefined ? {} : { grade }),
      line: new Float32Array(STOPS.flatMap((point) => [point.x, point.z])),
    });
    const ways = [
      way('pedestrian', 'bridge'),
      way('pedestrian', 'tunnel'),
      way('pedestrian', 'ground'),
      way('pedestrian'),
      way('footway', 'ground'),
      way('sidewalk'),
    ];
    const asked = { ...PRESET_READING, pedestrian: true };
    expect(
      pedestrianWaysOf(ways, BOX, asked).map((line) => [line.bridge, line.weight]),
    ).toStrictEqual([
      [true, 1],
      [true, 1],
      [false, 1],
      [false, 1],
    ]);
    // A circuit's reading leaves a tunnel out, as it does a street's.
    expect(
      pedestrianWaysOf(ways, BOX, { ...CIRCUIT_READING, pedestrian: true }).map(
        (line) => line.bridge,
      ),
    ).toStrictEqual([true, false, false]);
    expect(pedestrianWaysOf(ways, BOX, PRESET_READING)).toStrictEqual([]);
    expect(pedestrianWaysOf(ways, BOX, CIRCUIT_READING)).toStrictEqual([]);
  });

  it('clips a street to the tile', () => {
    const lines = streetsOf(
      [
        street('ground', [
          { x: -50, z: 0 },
          { x: 50, z: 0 },
        ]),
      ],
      { minX: 0, minZ: -10, maxX: 100, maxZ: 10 },
      PRESET_READING,
    );
    expect(lines.map((line) => line.points)).toStrictEqual([
      [
        { x: 0, z: 0 },
        { x: 50, z: 0 },
      ],
    ]);
  });
});

describe('drawPreset, the pure middle of main — #4335, D-10.1', () => {
  function draw(): { readonly drawn: DrawnPreset; readonly points: readonly LocalPoint[] } {
    const stops = STOPS.map((stop) => geographic(FRAME, stop));
    const drawn = drawPreset(streetsOf(TILE, BOX, PRESET_READING), FRAME, stops, true);
    return { drawn, points: drawn.places.map(localOf) };
  }

  it('draws the loop through every stop and back to the start, not repeating it', () => {
    const { drawn, points } = draw();
    expect(drawn.lengthMetres).toBeCloseTo(LOOP_METRES, 6);
    expect(points[0]?.x).toBeCloseTo(0, 6);
    expect(points[0]?.z).toBeCloseTo(0, 6);
    for (let at = 0; at < points.length; at += 1) {
      const a = points[at] as LocalPoint;
      const b = points[(at + 1) % points.length] as LocalPoint;
      const step = Math.hypot(a.x - b.x, a.z - b.z);
      expect(step, `the step after point ${String(at)}`).toBeGreaterThan(1);
      expect(step, `the step after point ${String(at)}`).toBeLessThanOrEqual(
        WRITTEN_STEP_METRES + 1e-6,
      );
    }
  });

  it('marks the tunnel’s inside, and only that, so its heights ramp between the portals', () => {
    const { drawn, points } = draw();
    points.forEach((point, at) => {
      expect(drawn.bridge[at], `point ${String(at)}`).toBe(bareEarth(point) === 300);
    });
    const heights = bridgeHeights(points.map(bareEarth), drawn.bridge);
    expect(Math.max(...heights)).toBe(100);
  });
});

describe('writtenHeights, the heights as the file holds them — #4404', () => {
  /** A 5 % climb sampled every 13 m, with noise and spikes from a fixed seed: arithmetic, no road. */
  function noisyClimb(): { readonly along: number[]; readonly raw: number[] } {
    let seed = 74;
    const random = (): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    const along = Array.from({ length: 200 }, (_, at) => at * 13);
    const raw = along.map(
      (metres) =>
        100 + metres * 0.05 + (random() < 0.08 ? (random() - 0.5) * 16 : 0) + random() * 0.3,
    );
    return { along, raw };
  }

  it('rounds to 0.1 m and runs the pass again until it has nothing left to do', () => {
    const { along, raw } = noisyClimb();
    // One pass, rounded, tips a step back over the bound on this profile…
    const once = removeArtefacts(raw, along).heights.map((height) => Math.round(height * 10) / 10);
    expect(removeArtefacts(once, along).repaired).toBeGreaterThan(0);
    // …and the heights as written are a profile the pass leaves alone.
    const { heights, repaired } = writtenHeights(raw, along);
    expect(repaired).toBeGreaterThan(0);
    for (const height of heights) expect(Math.round(height * 10) / 10).toBe(height);
    expect(removeArtefacts(heights, along).repaired).toBe(0);
    expect(Math.abs(steepestExcess(heights, along).excess)).toBeLessThanOrEqual(ARTEFACT_EXCESS);
  });

  it('refuses, writing nothing, when the pass is still repairing after its last round', () => {
    const { along, raw } = noisyClimb();
    // The profile above needs a second round; one is all it is given here.
    expect(() => writtenHeights(raw, along, removeArtefacts, 1)).toThrow(
      /still repairing after 1 rounds/,
    );
  });

  it('refuses, writing nothing, when an artefact step is left over the bound', () => {
    const along = Array.from({ length: 100 }, (_, at) => at * 12);
    const spiked = along.map((metres, at) => 100 + metres * 0.05 + (at === 50 ? 6 : 0));
    // A pass that settles at once but repairs nothing: both steps of the spike at 600 m stay.
    const idle: typeof removeArtefacts = (heights) => ({ heights, repaired: 0, afterJoin: 0 });
    expect(() => writtenHeights(spiked, along, idle)).toThrow(
      /2 artefact steps left, the worst ending 6(00|12) m along; nothing written/,
    );
    // The same profile through the real pass is written.
    expect(writtenHeights(spiked, along).repaired).toBe(1);
  });
});

describe('main, with the archive, 3DEP and the data directory stood in — #4335', () => {
  async function author(
    extra: readonly string[] = [],
    model: (point: LocalPoint, at: number) => number = bareEarth,
  ): Promise<{
    readonly readings: readonly (StreetReading | undefined)[];
    readonly written: readonly [string, string][];
    readonly printed: string;
  }> {
    const readings: (StreetReading | undefined)[] = [];
    const written: [string, string][] = [];
    let printed = '';
    const io: AuthorIo = {
      readStreets: (_archive, _frame, _tiles, reading) => {
        readings.push(reading);
        return Promise.resolve({
          streets: streetsOf(TILE, BOX, reading ?? CIRCUIT_READING),
          parks: [],
          digest: createHash('sha256'),
        });
      },
      sampleHeights: (places) =>
        Promise.resolve({
          heights: places.map((place, at) => model(localOf(place), at)),
          resolution: 1,
        }),
      readFile: () => Promise.reject(new Error('main read a file it was not asked to')),
      writeFile: (path, text) => {
        written.push([path, text]);
        return Promise.resolve();
      },
      print: (text) => {
        printed += text;
      },
    };
    const argv = [
      '--id',
      'test-loop',
      '--name',
      'Test Loop',
      '--group',
      'flat-or-rolling',
      '--archive',
      'https://tiles.example/test.pmtiles',
      '--start',
      argument(STOPS[0] as LocalPoint),
      '--via',
      argument(STOPS[1] as LocalPoint),
      '--via',
      argument(STOPS[2] as LocalPoint),
      '--loop',
      ...extra,
    ];
    expect(await main(argv, io)).toBe(0);
    return { readings, written, printed };
  }

  it('reads the streets with the preset’s reading: its tunnels and trunk roads', async () => {
    const { readings } = await author();
    expect(readings).toStrictEqual([PRESET_READING]);
  });

  it('with --pedestrian, reads pedestrian ways too — #4343', async () => {
    const { readings, written } = await author(['--pedestrian']);
    expect(readings).toStrictEqual([{ ...PRESET_READING, pedestrian: true }]);
    expect(written).toHaveLength(1);
  });

  it('with --loop, writes a closed loop through the tunnel, ramped between its portals', async () => {
    const { written, printed } = await author();
    expect(written).toHaveLength(1);
    const [path, text] = written[0] as [string, string];
    expect(path.endsWith('/src/game/presets/data/test-loop.json')).toBe(true);
    const file = parsePresetFile(JSON.parse(text), 'test-loop');
    expect(file.loop).toBe(true);
    // Measured on the sphere, which the local frame's flat metres are within 0.2 % of here.
    expect(Math.abs(file.lengthMetres - LOOP_METRES)).toBeLessThanOrEqual(LOOP_METRES * 0.002);
    const ends = [file.points.at(-1), file.points[0]].map((point) =>
      localOf({ latitude: point?.[0] as number, longitude: point?.[1] as number }),
    );
    const [last, first] = ends as [LocalPoint, LocalPoint];
    expect(Math.hypot(last.x - first.x, last.z - first.z)).toBeLessThanOrEqual(
      WRITTEN_STEP_METRES + 1,
    );
    expect(new Set(file.points.map((point) => point[2]))).toStrictEqual(new Set([100]));
    // What it prints is lengths, counts and digests, never a coordinate.
    // No number with a coordinate's decimals, so no stop's latitude or longitude…
    expect(printed).not.toMatch(/\d\.\d{4,}/);
    // …and, named, the one stop off both of the frame's axes.
    const [latitude, longitude] = argument(STOPS[2] as LocalPoint).split(',') as [string, string];
    expect(printed).not.toContain(latitude);
    expect(printed).not.toContain(longitude);
  });

  it('takes a spike the elevation model put on the road out of the file it writes — #4404', async () => {
    // Point 20 is on the ground, well clear of the tunnel and its portals.
    const spiked = (point: LocalPoint, at: number): number =>
      bareEarth(point) + (at === 20 ? 8 : 0);
    const { written, printed } = await author([], spiked);
    const file = parsePresetFile(JSON.parse((written[0] as [string, string])[1]), 'test-loop');
    expect(new Set(file.points.map((point) => point[2]))).toStrictEqual(new Set([100]));
    expect(printed).toContain('artefacts interpolated across: 1;');
  });
});

describe('main --artefacts-only, over a file already written — #4404', () => {
  it('rewrites only the heights, reading no archive and no 3DEP, and prints no coordinate', async () => {
    const raw = fixtureClimbFile();
    const original = parsePresetFile(raw, 'fixture-climb');
    // A 6 m spike a third of the way up.
    const points = original.points.map(
      (point, at) => [point[0], point[1], point[2] + (at === 33 ? 6 : 0)] as const,
    );
    const path = 'src/game/presets/data/fixture-climb.json';
    const written: [string, string][] = [];
    let printed = '';
    const io: AuthorIo = {
      readStreets: () => Promise.reject(new Error('read the archive')),
      sampleHeights: () => Promise.reject(new Error('asked 3DEP')),
      readFile: (at) => {
        expect(at).toBe(path);
        return Promise.resolve(JSON.stringify({ ...raw, points }));
      },
      writeFile: (at, text) => {
        written.push([at, text]);
        return Promise.resolve();
      },
      print: (text) => {
        printed += text;
      },
    };
    expect(await main(['--artefacts-only', path], io)).toBe(0);
    expect(written.map(([at]) => at)).toStrictEqual([path]);
    const file = parsePresetFile(JSON.parse((written[0] as [string, string])[1]), 'fixture-climb');
    // The spike is gone, and everything else is the file as it was.
    expect(file).toStrictEqual(original);
    expect(distancesAlong(file.points)).toStrictEqual(distancesAlong(original.points));
    expect(printed).toContain('artefacts interpolated across: 1;');
    expect(printed).not.toMatch(/\d\.\d{4,}/);
  });

  it('refuses the flag with no file after it', async () => {
    await expect(main(['--artefacts-only'])).rejects.toThrow(/--artefacts-only must name/);
  });

  it.each([
    ['a second file', ['--artefacts-only', 'a.json', 'b.json']],
    ['a drawing flag after the file', ['--artefacts-only', 'a.json', '--id', 'other']],
    ['a drawing flag before it', ['--id', 'other', '--artefacts-only', 'a.json']],
  ])('refuses any other argument beside it: %s', async (_, argv) => {
    const io: AuthorIo = {
      readStreets: () => Promise.reject(new Error('read the archive')),
      sampleHeights: () => Promise.reject(new Error('asked 3DEP')),
      readFile: () => Promise.reject(new Error('read a file')),
      writeFile: () => Promise.reject(new Error('wrote a file')),
      print: () => undefined,
    };
    await expect(main(argv, io)).rejects.toThrow(/takes one preset file and no other argument/);
  });

  it('refuses a flag where the file should be', async () => {
    await expect(main(['--artefacts-only', '--id'])).rejects.toThrow(/--artefacts-only must name/);
  });
});
