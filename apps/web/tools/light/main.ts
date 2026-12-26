// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Works out a built-in route's light, and writes the files a ride reads** —
 * #4641, epic #4637. Run by hand, from the repository's root:
 *
 *     pnpm --filter @onyourleft/web run light:bake -- central-park
 *     pnpm --filter @onyourleft/web run light:bake -- central-park --metres 600
 *     pnpm --filter @onyourleft/web run light:bake -- central-park --check
 *     pnpm --filter @onyourleft/web run light:bake -- central-park --stands
 *     pnpm --filter @onyourleft/web run light:bake -- --stands
 *
 * The route is any file's name under `src/game/presets/data/`. It reads the
 * route's map data from the published archive as a ride does, rides it to
 * gather what the app draws (`scene.ts`), has Blender work out the light
 * (`bake.ts`, `blender/bake_light.py`) TWICE, with the trees in leaf and with
 * them bare (#4846), and writes the files (`pack.ts`):
 *
 * - `public/light/<route>/`, one file a block of either set, and `LICENCE.txt`;
 * - `src/game/light-data/<route>.leaf.json` and `<route>.bare.json`, the
 *   indexes the app finds each set by.
 *
 * Both sets, on every run, from the one scene: so the two can never be of
 * different plantings or buildings. And neither is written where the bare one
 * is not the more open to the sky (`shipped.ts` §`pairWrong`): it would be the
 * leaf set under another name, which no ride can tell.
 *
 * ⚠️ **Whatever stands in either place is shipped by a build made then**, and
 * is worked out from OpenStreetMap's data: ADR 0118 lets a route's be committed
 * under the ODbL, once its planting is settled. Each file has a row in
 * `ASSETS.toml`, so a route lit again wants its rows made again: `check:repo`
 * and `shipped.test.ts` say which.
 *
 * **Run it again whenever what is planted or built changes**, the published
 * map's buildings among it. A ride notices most of that and draws the device's
 * light there instead (`light-witness.ts`, `stored-light.ts` §`StoredPlan`):
 * any mapped building near enough to shade the ground that is drawn, and the
 * plants and the houses the app places within 40 m of the rider. ⚠️ Not all:
 * a plant or such a house further off than that keeps its old shade until the
 * rider comes near, one plant of four may differ, a plant of another size or
 * height is the same plant to a ride, and a building's change of less than half
 * a metre may read as none. So a stale set is to be found
 * before it is ridden: `shipped.ts` says how, on every test run and, with
 * `--stands`, against the map itself, which `nightly.yml` does every night.
 *
 * `--metres` stops the ride there: a look at the first of a route in a tenth
 * of the time. Its index says how many, and the test run refuses it as a
 * route's light. `--check` writes nothing, and exits 1 if what it made is not
 * what is on disk. `--stands` neither writes nor needs Blender: it exits 1 if
 * what stands beside the route now is not what the files on disk were made for,
 * or a plant of it is of another size or height (#4907). With no route it asks
 * that of every route that has light here, and is content with none. Where the
 * `OYL_BASEMAP_R2_*` variables are set the archive is read through them
 * (`tools/demo/r2-archive.ts`). `--threads` is how many cores Blender may have
 * (4). The Blender version is the asset pipeline's pinned one, and any other is
 * refused; `BLENDER` names another place it is installed.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';

import {
  LIGHT_FILE_VERSION,
  LIGHT_TREES,
  type LightTrees,
  type StoredIndex,
} from '../../src/game/light-file';
import { lightIndexOf } from '../../src/game/light-index';
import { ODBL_LICENCE_URL, ODBL_NOTICE, PUBLISHED_BASEMAP_URL } from '../../src/map/basemap';
import { archiveOf } from '../demo/bake-route';

import { bakeLight, BLENDER, blenderVersion } from './bake';
import { crownsDigest, lightBlocks, lightSquares, type LightBlockFile } from './pack';
import { corridorOf, lightScene, routeOf, type LightScene } from './scene';
import {
  blockPath,
  blocksPath,
  bytesOf,
  indexPath,
  INDEXES,
  licenceText,
  litRoutes,
  madeFromNow,
  pairWrong,
  squaresApart,
  WEB,
  type MadeFrom,
} from './shipped';

const USAGE =
  'light:bake -- <route> [--metres <n>] [--threads <n>] [--check | --stands]   (a file under src/game/presets/data/)\n' +
  'light:bake -- --stands   (every route with light here)';

/** What was asked for, or `undefined` for a command this cannot read. */
export function lightAsked(args: readonly string[]):
  | {
      /** `undefined` for every route with light here, which only `stands` can be asked of. */
      readonly route: string | undefined;
      readonly metres: number | undefined;
      readonly threads: number;
      readonly check: boolean;
      readonly stands: boolean;
    }
  | undefined {
  try {
    const { values, positionals } = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        metres: { type: 'string' },
        threads: { type: 'string', default: '4' },
        check: { type: 'boolean', default: false },
        stands: { type: 'boolean', default: false },
      },
    });
    const [route, ...more] = positionals;
    const metres = values.metres === undefined ? undefined : Number(values.metres);
    const threads = Number(values.threads);
    if (route === undefined ? !values.stands : !/^[a-z0-9][a-z0-9-]*$/.test(route)) {
      return undefined;
    }
    if (more.length > 0) return undefined;
    if (metres !== undefined && !(metres > 0)) return undefined;
    if (!Number.isInteger(threads) || threads < 1) return undefined;
    if (values.check && values.stands) return undefined;
    return { route, metres, threads, check: values.check, stands: values.stands };
  } catch {
    return undefined;
  }
}

/** A block's entry in an index. */
const entryOf = (file: LightBlockFile) => ({
  bx: file.bx,
  bz: file.bz,
  bytes: file.bytes.length,
  digest: file.sha256.slice(0, 12),
});

/** The index of one set of a route's files, as text. */
export function indexText(
  scene: Pick<LightScene, 'route' | 'sun' | 'archiveIdentity' | 'metres' | 'crowns'>,
  trees: LightTrees,
  files: readonly LightBlockFile[],
  tool: string,
  from: MadeFrom,
): string {
  const { x, y, z } = scene.sun;
  const said = {
    version: LIGHT_FILE_VERSION,
    route: scene.route,
    trees,
    licence: 'ODbL-1.0',
    licenceUrl: ODBL_LICENCE_URL,
    notice: ODBL_NOTICE,
    metres: Math.round(scene.metres),
    from,
    archiveIdentity: scene.archiveIdentity,
    crowns: crownsDigest(scene),
    tool,
    sun: [x, y, z],
    blocks: files.map(entryOf).map(({ bx, bz, bytes, digest }) => [bx, bz, bytes, digest]),
  };
  return `${JSON.stringify(said, null, 1)}\n`;
}

/** Holds what is on disk under `web` to `scene`: whether every set there is still the light of what stands. */
async function stands(scene: LightScene, web: string): Promise<boolean> {
  let [found, whole] = [0, true];
  for (const trees of LIGHT_TREES) {
    const path = join(web, indexPath(scene.route, trees));
    if (!existsSync(path)) continue;
    const said = JSON.parse(readFileSync(path, 'utf8')) as { readonly crowns?: unknown };
    const index = lightIndexOf(said);
    if (index === undefined) throw new Error(`light: ${path} is not an index`);
    const apart = await squaresApart(scene, index, web);
    const grown = said.crowns !== crownsDigest(scene);
    found += 1;
    whole &&= apart === 0 && !grown;
    console.log(
      `${scene.route}, trees ${trees}: ${String(apart)} squares with something else in them, ` +
        `and its plants are ${grown ? 'NOT ' : ''}of the sizes and heights it was made for`,
    );
  }
  if (found === 0) console.error(`light: ${scene.route} has no stored light here`);
  return found > 0 && whole;
}

/** What one run writes: each file by its path from `apps/web`, how big each set is, and what is wrong with them. */
export interface MadeLight {
  readonly written: ReadonlyMap<string, Uint8Array | string>;
  readonly sets: readonly {
    readonly trees: LightTrees;
    readonly files: number;
    readonly bytes: number;
  }[];
  readonly wrong: readonly string[];
}

/** Works out both sets of `scene`'s light, and holds them to each other. Writes nothing. */
export async function madeLight(
  scene: LightScene,
  {
    from,
    tool,
    threads,
    blender = BLENDER,
  }: {
    readonly from: MadeFrom;
    readonly tool: string;
    readonly threads: number;
    readonly blender?: string;
  },
): Promise<MadeLight> {
  const { route } = scene;
  // By path, so that a block with nothing in it that sheds is one file for both sets.
  const blocks = new Map<string, Uint8Array>();
  const work = mkdtempSync(join(tmpdir(), 'oyl-light-'));
  const setOf = (trees: LightTrees): { readonly text: string; readonly index: StoredIndex } => {
    const baked = bakeLight(scene, trees, join(work, trees), threads, blender);
    const files = lightBlocks(lightSquares(scene, baked));
    for (const file of files) blocks.set(blockPath(route, entryOf(file)), file.bytes);
    const text = indexText(scene, trees, files, tool, from);
    const index = lightIndexOf(JSON.parse(text));
    if (index === undefined) throw new Error('light: made an index the app does not read');
    return { text, index };
  };
  let leaf, bare;
  try {
    [leaf, bare] = [setOf('leaf'), setOf('bare')];
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return {
    written: new Map<string, Uint8Array | string>([
      [`${blocksPath(route)}/LICENCE.txt`, licenceText()],
      [indexPath(route, 'leaf'), leaf.text],
      [indexPath(route, 'bare'), bare.text],
      ...blocks,
    ]),
    sets: [leaf, bare].map(({ index }) => ({
      trees: index.trees,
      files: index.blocks.length,
      bytes: bytesOf(index),
    })),
    wrong: await pairWrong(leaf.index, bare.index, (entry) => blocks.get(blockPath(route, entry))),
  };
}

/** Where a run finds things: a test gives its own, and so needs neither the map nor this checkout's light. */
export interface LightPlaces {
  /** `apps/web`, or a directory laid out as it is. */
  readonly web: string;
  /** A route's scene as it stands now, of its first `metres` or the whole. */
  readonly gather: (route: string, metres: number | undefined) => Promise<LightScene>;
  /** The program that works the light out: {@link BLENDER}, or a test's stand-in. */
  readonly blender?: string;
}

/** Reads `route`'s surroundings from the published map, and rides it. */
async function gatherFromMap(route: string, metres: number | undefined): Promise<LightScene> {
  const profile = routeOf(route);
  const { archive } = archiveOf(PUBLISHED_BASEMAP_URL);
  const { corridor, identity } = await corridorOf(route, profile, archive);
  return lightScene(route, profile, corridor, identity, metres);
}

/** Runs the command. Answers the exit code: of several routes, the worst of theirs. */
export async function main(
  args: readonly string[],
  places: LightPlaces = { web: WEB, gather: gatherFromMap },
): Promise<number> {
  const asked = lightAsked(args);
  if (asked === undefined) {
    console.error(USAGE);
    return 2;
  }
  const { route } = asked;
  if (route !== undefined) return lightRoute(route, asked, places);
  const lit = litRoutes(places.web);
  if (lit.length === 0) console.log('light: no route has stored light here');
  let worst = 0;
  for (const each of lit) {
    // A route that cannot be asked is no reason to leave the next one unasked.
    const answer = await lightRoute(each, asked, places).catch((error: unknown) => {
      console.error(`light: ${each} could not be asked:`, error);
      return 1;
    });
    worst = Math.max(worst, answer);
  }
  return worst;
}

/** Does what was `asked`, of `route`. Answers the exit code. */
async function lightRoute(
  route: string,
  asked: NonNullable<ReturnType<typeof lightAsked>>,
  { web, gather, blender }: LightPlaces,
): Promise<number> {
  const tool = asked.stands ? '' : blenderVersion(blender);
  const started = performance.now();
  const took = (): string => `${((performance.now() - started) / 1000).toFixed(0)} s`;
  const scene = await gather(route, asked.metres);
  const shed = scene.crowns.filter(({ bare }) => bare < 1).length;
  console.log(
    `${route}: ${String(scene.crowns.length)} plants, ${String(shed)} of them bare in winter, ` +
      `${String(scene.boxes.length)} models and ${String(scene.prisms.length)} mapped buildings, ` +
      `gathered by ${took()}`,
  );
  if (asked.stands) return (await stands(scene, web)) ? 0 : 1;
  const { written, sets, wrong } = await madeLight(scene, {
    from: madeFromNow(route, web),
    tool,
    threads: asked.threads,
    ...(blender === undefined ? {} : { blender }),
  });
  for (const { trees, files, bytes } of sets) {
    console.log(
      `${tool}; trees ${trees}: ${String(files)} files, ${String(bytes)} bytes for ` +
        `${scene.metres.toFixed(0)} m (${((bytes / scene.metres) * 1000).toFixed(0)} a kilometre), by ${took()}`,
    );
  }
  for (const each of wrong) console.error(`refused, and nothing written: ${each}`);
  if (wrong.length > 0) return 1;
  if (asked.check) {
    const differ = [...written].filter(([path, content]) => {
      const at = join(web, path);
      return !existsSync(at) || !readFileSync(at).equals(Buffer.from(content));
    });
    for (const [path] of differ) console.error(`differs: ${path}`);
    return differ.length === 0 ? 0 : 1;
  }
  rmSync(join(web, blocksPath(route)), { recursive: true, force: true });
  mkdirSync(join(web, blocksPath(route)), { recursive: true });
  mkdirSync(join(web, INDEXES), { recursive: true });
  for (const [path, content] of written) writeFileSync(join(web, path), content);
  return 0;
}
