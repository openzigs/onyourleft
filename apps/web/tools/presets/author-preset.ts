// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `pnpm --filter @onyourleft/web presets:author -- --id <id> --name "<Name>" --group flat-or-rolling|climb --start <lat>,<lon> --end <lat>,<lon> [--via <lat>,<lon>]… [--loop] [--segment <id>:<Name>:<startMetres>:<endMetres>]…`
 * `pnpm --filter @onyourleft/web presets:author -- --redraw src/game/presets/data/<id>.json`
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
 * 2. **The line.** `line.ts` §`drawLine`: the start, each `--via` in order,
 *    the end (or, with `--loop`, back to the start), each leg the cheapest
 *    path along the streets. A stop is how an author keeps a leg on the
 *    famous road; the road's OSM route relation may help find where to put
 *    one, and its id never enters the file (D-7.1).
 * 3. **The heights.** USGS 3DEP's bare-earth elevation service, sampled at
 *    every point (`author-circuit.ts` §`sampleHeights`), with the heights
 *    across each bridge or tunnel ramped between the structure's two ends
 *    (`line.ts` §`densifyLine`, `loop.ts` §`bridgeHeights`, D-10.1), for a
 *    loop as for an open line. **Never Copernicus-derived heights**,
 *    and never the in-app terrain archive, which mixes them in (D-7.3).
 * 4. **The file.** Read back through the app's own reader
 *    (`src/game/presets/preset-file.ts` §`parsePresetFile`) before it is
 *    written; no OSM id, no OSM name, no street name and no address goes in.
 *
 * `--redraw` reads a file already written, steers the new line through its
 * own points every {@link REDRAW_STOP_METRES} metres, keeps its name, group,
 * loop and segments, and draws it again, so a redraw after an archive refresh
 * is a reviewable diff with no stop written down anywhere.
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
import { bridgeHeights, buildGraph, type LocalPoint } from '../circuits/loop';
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
  };
}

export async function main(argv: readonly string[]): Promise<number> {
  const args = await parseArguments(argv);
  const frame = args.stops[0] as CorridorFrame;
  const read = await readStreets(
    args.archive,
    frame,
    tilesRound(args.stops, MARGIN_METRES),
    PRESET_READING,
  );
  const graph = buildGraph(read.streets);
  const line = drawLine(
    graph,
    args.stops.map((stop) => local(frame, stop)),
    args.loop,
    SNAP_METRES,
  );
  process.stdout.write(
    `line: ${line.lengthMetres.toFixed(0)} m through ${String(args.stops.length)} stops\n`,
  );
  const corners = line.nodes.map((node) => graph.nodes[node] as LocalPoint);
  const dense = densifyLine(corners, line.bridge, WRITTEN_STEP_METRES, args.loop);
  const places = dense.points.map((point) => geographic(frame, point));
  const sampled = await sampleHeights(places, read.digest);
  const heights = bridgeHeights(sampled.heights, dense.bridge);
  const points: PresetPoint[] = places.map(
    (each, at) =>
      [round(each.latitude, 6), round(each.longitude, 6), round(heights[at] as number, 1)] as const,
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
  await writeFile(args.out, written);
  let climb = 0;
  for (let at = 1; at < points.length; at += 1) {
    const rise = (points[at] as PresetPoint)[2] - (points[at - 1] as PresetPoint)[2];
    if (rise > 0) climb += rise;
  }
  process.stdout.write(
    `wrote ${args.id}: ${String(file.lengthMetres)} m, ${String(points.length)} points, ` +
      `about ${climb.toFixed(0)} m of climbing, ${String(file.segments.length)} segments, ` +
      `${String(Buffer.byteLength(written))} bytes, 3DEP resolution ${String(sampled.resolution)} m\n` +
      `sha256 ${createHash('sha256').update(written).digest('hex')}\n` +
      `inputsha256 ${read.digest.digest('hex')}\n`,
  );
  return 0;
}
