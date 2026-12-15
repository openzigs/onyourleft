// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `pnpm --filter @onyourleft/web presets:author -- --id <id> --name "<Name>" --group flat-or-rolling|climb --start <lat>,<lon> --end <lat>,<lon> [--via <lat>,<lon>]… [--loop] [--pedestrian] [--segment <id>:<Name>:<startMetres>:<endMetres>]…`
 * `pnpm --filter @onyourleft/web presets:author -- --redraw src/game/presets/data/<id>.json [--pedestrian]`
 * `pnpm --filter @onyourleft/web presets:author -- --artefacts-only src/game/presets/data/<id>.json`
 *
 * Draws one built-in preset route — #4335, ADR 0112 D-7 — and writes it to
 * `src/game/presets/data/<id>.json`. **Run by a developer, by hand, never in
 * CI** (D-7.1, ADR 0056 D-9's rule): it reads the project's own basemap
 * archive and USGS 3DEP over the network. Nothing in CI calls it, and no
 * workflow names it.
 *
 * 1. **The streets.** Every z15 tile in the box round the start, the end and
 *    every `--via`, widened by {@link MARGIN_METRES}, from the archive
 *    `map/basemap.ts` §`PUBLISHED_BASEMAP_URL` names (or `--archive`),
 *    through the circuits' reader (`../circuits/author-circuit.ts`
 *    §`readStreets`) with {@link PRESET_READING}, which decodes no name and
 *    no id. Unlike a circuit, a preset keeps its tunnels, flagged like a
 *    bridge so step 3 ramps them, and rides trunk roads and their links (at
 *    a dearer weight than a primary road, so a leg keeps to one only where a
 *    stop puts it). Motorways, other slip roads, service roads and alleys
 *    are still left out: a service road is mostly a driveway or a car park.
 *    With `--pedestrian` (#4343) a pedestrian way is ridden too, at a quiet
 *    street's weight, with its bridges ramped as a street's: for a road the
 *    map files as one, such as Central Park's drives, which are closed to
 *    cars. Pass it again with `--redraw`; the file does not record it.
 * 2. **The line.** `line.ts` §`drawLine`: the start, each `--via` in order,
 *    the end (or, with `--loop`, back to the start), each leg the cheapest
 *    path along the streets. A stop is how an author keeps a leg on the
 *    famous road; the road's OSM route relation may help find where to put
 *    one, and its id never enters the file (D-7.1). An open line's start and
 *    end are moved to the nearest street on the ground, never onto a bridge
 *    or into a tunnel, or the script stops and says which stop.
 * 3. **The heights.** USGS 3DEP's bare-earth elevation service, sampled at
 *    every point (`author-circuit.ts` §`sampleHeights`), with the heights
 *    across each bridge or tunnel ramped between the structure's two ends
 *    (`line.ts` §`densifyLine`, `loop.ts` §`bridgeHeights`, D-10.1), for a
 *    loop as for an open line. Two structures that meet at one node are
 *    ramped as one, from the outer end of the first to the outer end of the
 *    second: read the profile across such a place. **Never Copernicus-derived heights**,
 *    and never the in-app terrain archive, which mixes them in (D-7.3).
 *    Then the elevation model's artefacts are interpolated across
 *    (`artefacts.ts` §`removeArtefacts`, #4404): a step whose grade is more
 *    than `ARTEFACT_EXCESS` off the grade of the 100 m round it, which the
 *    trainer would feel as a sudden ramp the road does not have.
 * 4. **The file.** Read back through the app's own reader
 *    (`src/game/presets/preset-file.ts` §`parsePresetFile`) before it is
 *    written; no OSM id, no OSM name, no street name and no address goes in.
 *
 * `--redraw` reads a file already written, steers the new line through its
 * own points every {@link REDRAW_STOP_METRES} metres, keeps its name, group,
 * loop and segments, and draws it again, so a redraw after an archive refresh
 * is a reviewable diff with no stop written down anywhere.
 *
 * `--artefacts-only` reads a file already written and runs only step 3's
 * artefact pass over its own heights. It reads no archive and no 3DEP, so the
 * line, the length, the segments and the route's `inputsha256` stay as they
 * were and only heights change: how the files drawn before #4404 were
 * repaired.
 *
 * What it prints is lengths, counts and digests: the `sha256` of the file and
 * the `inputsha256` over every tile read and every 3DEP answer, which the
 * route's row in `ASSETS.toml` records with the archive build it was drawn
 * through (D-6.3). **It prints no coordinate**, and every error names the
 * field and the constraint and never the value (ADR 0004 D): put a start in a
 * shell history, never in an issue or a pull request (D-9.2).
 */

import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { METRES_PER_DEGREE_LATITUDE, type CorridorFrame } from '@onyourleft/map-features';

import {
  distancesAlong,
  parsePresetFile,
  PRESET_FILE_FORMAT,
  PRESET_FILE_VERSION,
  PRESET_GROUPS,
  PRESET_HEIGHTS_DATASET,
  PRESET_LICENCE,
  presetLength,
  type PresetFile,
  type PresetGroup,
  type PresetPoint,
  type PresetSegment,
} from '../../src/game/presets/preset-file';
import { PUBLISHED_BASEMAP_URL } from '../../src/map/basemap';
import {
  geographic,
  readStreets,
  sampleHeights,
  type StreetReading,
} from '../circuits/author-circuit';
import { bridgeHeights, buildGraph, type LocalPoint, type StreetLine } from '../circuits/loop';
import { artefactSteps, removeArtefacts, steepestExcess } from './artefacts';
import { densifyLine, drawLine, stopsAlong, tilesRound } from './line';

/**
 * What a preset reads beyond a circuit (ADR 0112 D-10.1, #4335): its tunnels,
 * kept and ramped like a bridge, and trunk roads and their links, which a
 * famous road may be. Never a service road (`author-circuit.ts` §`weightOf`).
 */
export const PRESET_READING: StreetReading = { tunnels: true, trunk: true };

/** How far past the box round the stops the streets are read. */
export const MARGIN_METRES = 2000;

/** How far a stop may be from the street it is moved to. */
export const SNAP_METRES = 250;

/** The widest gap between two points written: well inside the format's 50 m. */
export const WRITTEN_STEP_METRES = 15;

/** How far apart `--redraw` puts the stops it reads off a file. */
export const REDRAW_STOP_METRES = 2000;

function round(value: number, places: number): number {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
}

/** The file as written: two-space JSON, one point a line, as Prettier leaves it. */
export function serialisePreset(file: PresetFile): string {
  const { points, ...rest } = file;
  const head = JSON.stringify(rest, null, 2).replace(/\n}$/, '');
  const lines = points.map((point) => `    [${point.map(String).join(', ')}]`).join(',\n');
  return `${head},\n  "points": [\n${lines}\n  ]\n}\n`;
}

/** `<lat>,<lon>`, or a refusal that names the flag and not the value. */
function place(flag: string, value: string | undefined): CorridorFrame {
  const parts = value?.split(',').map(Number);
  if (parts?.length !== 2 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`arguments: ${flag} must be <latitude>,<longitude>`);
  }
  return { latitude: parts[0] as number, longitude: parts[1] as number };
}

/** `<id>:<Name>:<startMetres>:<endMetres>`; the file's reader checks the rest. */
export function segmentArgument(value: string): PresetSegment {
  const [id, name, start, end] = value.split(':');
  if (id === undefined || name === undefined || start === undefined || end === undefined) {
    throw new Error('arguments: --segment must be <id>:<Name>:<startMetres>:<endMetres>');
  }
  return { id, name, startMetres: Number(start), endMetres: Number(end) };
}

/** The local point of `place` in `frame`: the inverse of `geographic`. */
function local(frame: CorridorFrame, at: CorridorFrame): LocalPoint {
  const perLon = METRES_PER_DEGREE_LATITUDE * Math.cos((frame.latitude * Math.PI) / 180);
  return {
    x: -(at.longitude - frame.longitude) * perLon,
    z: (at.latitude - frame.latitude) * METRES_PER_DEGREE_LATITUDE,
  };
}

interface Arguments {
  readonly id: string;
  readonly name: string;
  readonly group: PresetGroup;
  readonly loop: boolean;
  readonly stops: readonly CorridorFrame[];
  readonly segments: readonly PresetSegment[];
  readonly archive: string;
  readonly out: string;
  /** The streets read: {@link PRESET_READING}, with pedestrian ways when `--pedestrian`. */
  readonly reading: StreetReading;
}

const DATA = join(dirname(fileURLToPath(import.meta.url)), '../../src/game/presets/data');

async function parseArguments(argv: readonly string[]): Promise<Arguments> {
  const value = (flag: string): string | undefined => {
    const at = argv.indexOf(flag);
    return at < 0 ? undefined : argv[at + 1];
  };
  const every = (flag: string): string[] =>
    argv.flatMap((arg, at) =>
      arg === flag && argv[at + 1] !== undefined ? [argv[at + 1] as string] : [],
    );
  const archive = value('--archive') ?? PUBLISHED_BASEMAP_URL;
  const reading = argv.includes('--pedestrian')
    ? { ...PRESET_READING, pedestrian: true }
    : PRESET_READING;
  const redraw = value('--redraw');
  if (redraw !== undefined) {
    const file = parsePresetFile(JSON.parse(await readFile(redraw, 'utf8')));
    const points = file.points.map(([latitude, longitude]) => ({ latitude, longitude }));
    return {
      id: file.id,
      name: file.name,
      group: file.group,
      loop: file.loop,
      stops: stopsAlong(points, distancesAlong(file.points), REDRAW_STOP_METRES),
      segments: file.segments,
      archive,
      out: redraw,
      reading,
    };
  }
  const id = value('--id');
  const name = value('--name');
  const group = value('--group');
  if (id === undefined || name === undefined || !PRESET_GROUPS.includes(group as PresetGroup)) {
    throw new Error(`arguments: --id, --name and --group ${PRESET_GROUPS.join('|')} are required`);
  }
  const loop = argv.includes('--loop');
  const start = place('--start', value('--start'));
  const vias = every('--via').map((via) => place('--via', via));
  const stops = loop ? [start, ...vias] : [start, ...vias, place('--end', value('--end'))];
  return {
    id,
    name,
    group: group as PresetGroup,
    loop,
    stops,
    segments: every('--segment').map(segmentArgument),
    archive,
    out: join(DATA, `${id}.json`),
    reading,
  };
}

/** A preset's line before its heights: what {@link drawPreset} answers. */
export interface DrawnPreset {
  /** The line along the streets, before it is densified. */
  readonly lengthMetres: number;
  /** Every point to be written, no two over {@link WRITTEN_STEP_METRES} apart. */
  readonly places: readonly { readonly latitude: number; readonly longitude: number }[];
  /** Whether each of {@link places} is on a bridge or in a tunnel (D-10.1). */
  readonly bridge: readonly boolean[];
}

/**
 * The pure middle of {@link main}: the streets read round `frame`, through
 * `stops` in turn (back to the first when `loop`), to the points to be
 * written and which of them are on a structure. Steps 2 and the first half
 * of 3 above, with no archive and no 3DEP.
 */
export function drawPreset(
  streets: readonly StreetLine[],
  frame: CorridorFrame,
  stops: readonly CorridorFrame[],
  loop: boolean,
): DrawnPreset {
  const graph = buildGraph(streets);
  const line = drawLine(
    graph,
    stops.map((stop) => local(frame, stop)),
    loop,
    SNAP_METRES,
  );
  const corners = line.nodes.map((node) => graph.nodes[node] as LocalPoint);
  const dense = densifyLine(corners, line.bridge, WRITTEN_STEP_METRES, loop);
  return {
    lengthMetres: line.lengthMetres,
    places: dense.points.map((point) => geographic(frame, point)),
    bridge: dense.bridge,
  };
}

/**
 * What {@link main} reads, asks and writes: the archive, 3DEP, the data
 * directory and the terminal, or a test's stand-ins for them.
 */
export interface AuthorIo {
  readonly readStreets: typeof readStreets;
  readonly sampleHeights: typeof sampleHeights;
  readonly readFile: (path: string) => Promise<string>;
  readonly writeFile: (path: string, text: string) => Promise<void>;
  readonly print: (text: string) => void;
}

const NETWORK: AuthorIo = {
  readStreets,
  sampleHeights,
  readFile: (path) => readFile(path, 'utf8'),
  writeFile: (path, text) => writeFile(path, text),
  print: (text) => {
    process.stdout.write(text);
  },
};

/** How many times {@link writtenHeights} runs the pass over its own rounded answer, at most. */
const SETTLE_ROUNDS = 8;

/**
 * The heights as written: the artefact pass (`artefacts.ts`, #4404), each
 * rounded to 0.1 m, and the pass again over the rounded heights until it has
 * nothing left to do — rounding can tip a step just over the bound — so a
 * written file is one the pass leaves as it is. `along` is the distance along
 * the written points, and `repaired` counts every repair in every round. Throws,
 * so that nothing is written, if the pass is still repairing after `rounds`
 * rounds or leaves an artefact step behind. `pass` and `rounds` default to
 * {@link removeArtefacts} and {@link SETTLE_ROUNDS}; a test stands in for them.
 */
export function writtenHeights(
  heights: readonly number[],
  along: readonly number[],
  pass: typeof removeArtefacts = removeArtefacts,
  rounds = SETTLE_ROUNDS,
): { readonly heights: readonly number[]; readonly repaired: number } {
  let current = heights;
  let repaired = 0;
  let settled = false;
  for (let count = 0; count < rounds && !settled; count += 1) {
    const once = pass(current, along);
    current = once.heights.map((height) => round(height, 1));
    repaired += once.repaired;
    settled = once.repaired === 0;
  }
  if (!settled) {
    throw new Error(
      `artefacts: the pass was still repairing after ${String(rounds)} rounds; nothing written`,
    );
  }
  const left = artefactSteps(current, along);
  if (left.length > 0) {
    // The distance along, never a coordinate (ADR 0004 D).
    const metres = (along[left[0] as number] as number).toFixed(0);
    throw new Error(
      `artefacts: ${String(left.length)} artefact steps left, the worst ending ${metres} m along; nothing written`,
    );
  }
  return { heights: current, repaired };
}

/** What the artefact pass did, as a line to print: a count and a percentage, no coordinate. */
function artefactLine(
  repaired: number,
  heights: readonly number[],
  along: readonly number[],
): string {
  const { excess } = steepestExcess(heights, along);
  return (
    `artefacts interpolated across: ${String(repaired)}; the steepest step is now ` +
    `${(Math.abs(excess) * 100).toFixed(1)} % off the 100 m round it\n`
  );
}

/** `--artefacts-only`: the artefact pass over a written file's own heights, and nothing else. */
async function artefactsOnly(path: string, io: AuthorIo): Promise<number> {
  const file = parsePresetFile(JSON.parse(await io.readFile(path)));
  const along = distancesAlong(file.points);
  const { heights, repaired } = writtenHeights(
    file.points.map((point) => point[2]),
    along,
  );
  const points: PresetPoint[] = file.points.map(
    ([latitude, longitude], at) => [latitude, longitude, heights[at] as number] as const,
  );
  const written = serialisePreset({ ...file, points });
  parsePresetFile(JSON.parse(written), file.id);
  await io.writeFile(path, written);
  io.print(
    artefactLine(repaired, heights, along) +
      `wrote ${file.id}: only its heights; no archive and no 3DEP read\n` +
      `sha256 ${createHash('sha256').update(written).digest('hex')}\n`,
  );
  return 0;
}

export async function main(argv: readonly string[], io: AuthorIo = NETWORK): Promise<number> {
  if (argv.includes('--artefacts-only')) {
    // The flag and one file: anything more is a drawing argument, refused here.
    const [, path, ...rest] = argv;
    if (rest.length > 0) {
      throw new Error('arguments: --artefacts-only takes one preset file and no other argument');
    }
    if (path === undefined || path.startsWith('--')) {
      throw new Error('arguments: --artefacts-only must name a preset file');
    }
    return artefactsOnly(path, io);
  }
  const args = await parseArguments(argv);
  const frame = args.stops[0] as CorridorFrame;
  const read = await io.readStreets(
    args.archive,
    frame,
    tilesRound(args.stops, MARGIN_METRES),
    args.reading,
  );
  const drawn = drawPreset(read.streets, frame, args.stops, args.loop);
  io.print(`line: ${drawn.lengthMetres.toFixed(0)} m through ${String(args.stops.length)} stops\n`);
  const places = drawn.places;
  const sampled = await io.sampleHeights(places, read.digest);
  const flat: PresetPoint[] = places.map(
    (each) => [round(each.latitude, 6), round(each.longitude, 6), 0] as const,
  );
  const along = distancesAlong(flat);
  const { heights, repaired } = writtenHeights(bridgeHeights(sampled.heights, drawn.bridge), along);
  const points: PresetPoint[] = flat.map(
    ([latitude, longitude], at) => [latitude, longitude, heights[at] as number] as const,
  );
  const file: PresetFile = {
    format: PRESET_FILE_FORMAT,
    version: PRESET_FILE_VERSION,
    id: args.id,
    name: args.name,
    group: args.group,
    loop: args.loop,
    lengthMetres: Math.round(presetLength(points, args.loop)),
    heights: { dataset: PRESET_HEIGHTS_DATASET, resolutionMetres: sampled.resolution },
    licence: { ...PRESET_LICENCE, through: args.archive },
    segments: args.segments,
    points,
  };
  // Read back through the app's own reader before it is written.
  parsePresetFile(JSON.parse(serialisePreset(file)), args.id);
  const written = serialisePreset(file);
  await io.writeFile(args.out, written);
  let climb = 0;
  for (let at = 1; at < points.length; at += 1) {
    const rise = (points[at] as PresetPoint)[2] - (points[at - 1] as PresetPoint)[2];
    if (rise > 0) climb += rise;
  }
  io.print(
    artefactLine(repaired, heights, along) +
      `wrote ${args.id}: ${String(file.lengthMetres)} m, ${String(points.length)} points, ` +
      `about ${climb.toFixed(0)} m of climbing, ${String(file.segments.length)} segments, ` +
      `${String(Buffer.byteLength(written))} bytes, 3DEP resolution ${String(sampled.resolution)} m\n` +
      `sha256 ${createHash('sha256').update(written).digest('hex')}\n` +
      `inputsha256 ${read.digest.digest('hex')}\n`,
  );
  return 0;
}
