// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A CPU profile of the scene's frames on a ride through the made-up street
 * grid** — #4749, epic #4637. What #4709 and #4748 measured by hand, kept, so
 * that the next cost is looked for on the same ride and on a road that runs
 * the way a real one does.
 *
 * Run by hand from `apps/web`:
 *
 *     pnpm run scene:profile
 *     pnpm run scene:profile -- --heading 0,20,45
 *     pnpm run scene:profile -- --heading 20 --from 2460 --to end
 *     pnpm run scene:profile -- --length 2200 --from 1660 --to end --out <directory>
 *
 * - The town is `footprint-fixtures-testing.ts` §`neighbourhoodFixture`,
 *   planned and lotted as a ride's corridor is, and each frame is built by
 *   `browser/realistic/frame.ts` §`rideFrame`, the browser gate's builder, on
 *   the top realistic rung with the free ride's traffic.
 * - `--heading` turns the town's road, degrees east of north, a ride for
 *   each. **The report's first line says which way the road ran**, read from
 *   the road that was ridden, and where it was ridden. A road running due
 *   north is the cheapest there is for anything that keeps a box square to
 *   the axes: profile another as well.
 * - `--to end` rides to the road's end, and `--length` puts that end where
 *   the town still stands: its streets end at 2 100 m, and a road no shorter
 *   than 2 200 m holds all of it. A shorter one is a command it cannot read.
 * - `--out` writes each ride's `.cpuprofile`, for a browser's profiler, named
 *   by the heading that was ridden, and says where: a second ride on one
 *   heading is `-2`, and does not replace the first.
 *
 * It measures the scene's own CPU time on this machine and no drawing: no
 * frame is drawn. Numbers from two machines, or from one that was busy, do
 * not compare. It exits 2 for a command it cannot read.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { Session } from 'node:inspector/promises';
import { join } from 'node:path';
import process from 'node:process';

import type { RouteProfile } from '@onyourleft/domain';

import { rideFrame } from '../../browser/realistic/frame';
import { plannedTown } from '../../browser/realistic/town';
import { mappedTown } from '../../src/game/footprint-buildings';
import { neighbourhoodFixture } from '../../src/game/footprint-fixtures-testing';
import { mappedBuildingsOf } from '../../src/game/mapped-buildings';
import { REALISTIC_LADDER, type QualitySettings } from '../../src/game/quality';

import {
  askedOf,
  frameDistances,
  profileFileName,
  reportLines,
  USAGE,
  type Measured,
  type ProfileAsked,
} from './report';

/** The made-up street grid on a road at `heading`, `length` metres long, planned and lotted as a ride's corridor is. */
export function townAt(
  heading: number,
  length: number,
): {
  readonly fixture: ReturnType<typeof neighbourhoodFixture>;
  readonly town: NonNullable<Parameters<typeof rideFrame>[0]['town']>;
} {
  const fixture = neighbourhoodFixture(undefined, { heading, length });
  const { land, plans, urban } = plannedTown(fixture, []);
  return {
    fixture,
    town: {
      corridor: fixture.corridor,
      land,
      buildings: mappedBuildingsOf(plans),
      lots: mappedTown(fixture.corridor, plans, urban),
    },
  };
}

/** One frame of the profile's ride, `distance` metres along: the top realistic rung, the free ride's traffic. */
export function profiledFrame(
  { fixture, town }: ReturnType<typeof townAt>,
  distance: number,
): ReturnType<typeof rideFrame> {
  return rideFrame({
    profile: fixture.profile,
    origin: fixture.origin,
    distance,
    elapsed: distance / 9,
    rung: REALISTIC_LADDER[0] as QualitySettings,
    pacerOff: true,
    town,
  });
}

/**
 * Which way a straight road runs, degrees east of north to a tenth, read from
 * its two ends. **What the report says is this, not what was asked for**, so
 * that a ride on another road than the one asked cannot be reported as it.
 */
export function roadHeading(profile: RouteProfile): number {
  // A route has two points at the least (`routeProfile`).
  const first = profile.positions[0] as RouteProfile['positions'][number];
  const last = profile.positions.at(-1) as RouteProfile['positions'][number];
  const north = last.latitude - first.latitude;
  const east = (last.longitude - first.longitude) * Math.cos((first.latitude * Math.PI) / 180);
  return Math.round((Math.atan2(east, north) * 1_800) / Math.PI) / 10;
}

/** A ride of `town`: each call rides it once, and hands back how many frames it built. */
export function rideTown(town: ReturnType<typeof townAt>, asked: ProfileAsked): () => number {
  const distances = frameDistances(asked);
  return () => {
    let built = 0;
    for (const distance of distances) {
      profiledFrame(town, distance);
      built += 1;
    }
    return built;
  };
}

/**
 * One heading's rides, profiled: one to warm up, then `asked.rides` under the profiler.
 *
 * ⚠️ **Never in a test's own process** — #4768. Enabling the profiler and
 * letting the session go turns the whole isolate's coverage from exact counts
 * to best effort, whichever session started it, and Vitest's V8 coverage is
 * another session on the same isolate: every file that test's worker ran then
 * read each function it had called as covered throughout. `main.test.ts` runs
 * the command in a process of its own, and refuses a session in the worker.
 */
async function measure(asked: ProfileAsked, heading: number): Promise<Measured> {
  const session = new Session();
  const town = townAt(heading, asked.length);
  const ride = rideTown(town, asked);
  let frames = ride();
  session.connect();
  await session.post('Profiler.enable');
  await session.post('Profiler.setSamplingInterval', { interval: 200 });
  await session.post('Profiler.start');
  const cpuMillisecondsAFrame: number[] = [];
  for (let each = 0; each < asked.rides; each += 1) {
    const before = process.cpuUsage();
    frames = ride();
    cpuMillisecondsAFrame.push(process.cpuUsage(before).user / 1_000 / frames);
  }
  const { profile } = await session.post('Profiler.stop');
  session.disconnect();
  return {
    heading: roadHeading(town.fixture.profile),
    frames,
    cpuMillisecondsAFrame,
    profile,
  };
}

/** What a caller may set for a run: where lines are printed, and how a heading is measured. */
export interface ProfileOptions {
  readonly print?: (line: string) => void;
  readonly measure?: (asked: ProfileAsked, heading: number) => Promise<Measured>;
}

/** Runs `scene:profile` for `args`, and hands back its exit code. */
export async function main(args: readonly string[], options: ProfileOptions = {}): Promise<number> {
  const print = options.print ?? ((line: string) => process.stdout.write(`${line}\n`));
  const asked = askedOf(args);
  if (asked === undefined) {
    process.stderr.write(USAGE);
    return 2;
  }
  print(
    'scene profile: the made-up street grid (footprint-fixtures-testing.ts §neighbourhoodFixture), ' +
      'top realistic rung, Node ' +
      process.version,
  );
  // How many of this run's rides were on each heading, for their files' names.
  const ridden = new Map<number, number>();
  for (const heading of asked.headings) {
    const measured = await (options.measure ?? measure)(asked, heading);
    for (const line of reportLines(asked, measured)) print(line);
    if (asked.out !== undefined) {
      const nth = (ridden.get(measured.heading) ?? 0) + 1;
      ridden.set(measured.heading, nth);
      const file = join(asked.out, profileFileName(measured.heading, nth));
      await mkdir(asked.out, { recursive: true });
      await writeFile(file, JSON.stringify(measured.profile));
      print(`profile written to ${file}`);
    }
  }
  return 0;
}
