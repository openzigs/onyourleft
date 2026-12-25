// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Works out a built-in route's light, and writes the files a ride reads** —
 * #4641, epic #4637. Run by hand, from the repository's root:
 *
 *     pnpm --filter @onyourleft/web run light:bake -- central-park
 *     pnpm --filter @onyourleft/web run light:bake -- central-park --metres 600
 *     pnpm --filter @onyourleft/web run light:bake -- central-park --check
 *
 * The route is any file's name under `src/game/presets/data/`. It reads the
 * route's map data from the published archive as a ride does, rides it to
 * gather what the app draws (`scene.ts`), has Blender work out the light
 * (`bake.ts`, `blender/bake_light.py`) and writes the files (`pack.ts`):
 *
 * - `public/light/<route>/`, one file a block, and `LICENCE.txt`;
 * - `src/game/light-data/<route>.json`, the index the app finds them by.
 *
 * ⚠️ **Git ignores both.** They are worked out from OpenStreetMap's data. ADR
 * 0118 lets a route's be committed under the ODbL, once its planting is
 * settled; the first to be committed takes the two lines out of `.gitignore`.
 * `check:repo` refuses them while they are there (`ASSET001`), and a build
 * made then ships them: move them away before either.
 *
 * **Run it again whenever what is planted changes.** Nothing here knows what
 * is planted: a ride whose trees are not the ones the light was worked out
 * for draws the device's light instead (`stored-light.ts` §`agreement`), so
 * plants that moved never leave wrong light, only no light. ⚠️ Buildings are
 * not compared: run it again when a building or a house front changes, or the
 * old one's shade stays.
 *
 * `--metres` stops the ride there: a look at the first of a route in a tenth
 * of the time. `--check` writes nothing, and exits 1 if what it made is not
 * what is on disk. `--threads` is how many cores Blender may have (4). The
 * Blender version is the asset pipeline's pinned one, and any other is
 * refused; `BLENDER` names another place it is installed.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { LIGHT_FILE_VERSION, lightBlockUrl } from '../../src/game/light-file';
import { ODBL_LICENCE_URL, ODBL_NOTICE, PUBLISHED_BASEMAP_URL } from '../../src/map/basemap';
import { archiveSource, corridorArchiveFrom } from '../../src/world-data/corridor-source';

import { bakeLight, blenderVersion } from './bake';
import { lightBlocks, lightSquares, type LightBlockFile } from './pack';
import { corridorOf, lightScene, routeOf, type LightScene } from './scene';

const PUBLIC = fileURLToPath(new URL('../../public/', import.meta.url));
const INDEXES = fileURLToPath(new URL('../../src/game/light-data/', import.meta.url));

const USAGE =
  'light:bake -- <route> [--metres <n>] [--threads <n>] [--check]   (a file under src/game/presets/data/)';

/** What was asked for, or `undefined` for a command this cannot read. */
export function lightAsked(args: readonly string[]):
  | {
      readonly route: string;
      readonly metres: number | undefined;
      readonly threads: number;
      readonly check: boolean;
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
      },
    });
    const [route, ...more] = positionals;
    const metres = values.metres === undefined ? undefined : Number(values.metres);
    const threads = Number(values.threads);
    if (route === undefined || !/^[a-z0-9][a-z0-9-]*$/.test(route) || more.length > 0) {
      return undefined;
    }
    if (metres !== undefined && !(metres > 0)) return undefined;
    if (!Number.isInteger(threads) || threads < 1) return undefined;
    return { route, metres, threads, check: values.check };
  } catch {
    return undefined;
  }
}

/** The index of a route's files, as text. */
export function indexText(
  scene: Pick<LightScene, 'route' | 'sun' | 'archiveIdentity'>,
  files: readonly LightBlockFile[],
  tool: string,
): string {
  const { x, y, z } = scene.sun;
  const said = {
    version: LIGHT_FILE_VERSION,
    route: scene.route,
    licence: 'ODbL-1.0',
    licenceUrl: ODBL_LICENCE_URL,
    notice: ODBL_NOTICE,
    archiveIdentity: scene.archiveIdentity,
    tool,
    sun: [x, y, z],
    blocks: files.map((file) => [file.bx, file.bz, file.bytes.length, file.sha256.slice(0, 12)]),
  };
  return `${JSON.stringify(said, null, 1)}\n`;
}

/** The notice beside a route's files: ODbL 1.0 §4.2 and §4.3, and §4.6's offer of the method. */
export function licenceText(route: string): string {
  return [
    `On Your Left: the light of the built-in route "${route}"`,
    '',
    ODBL_NOTICE,
    '',
    '© OpenStreetMap contributors: https://www.openstreetmap.org/copyright',
    `Open Database License 1.0: ${ODBL_LICENCE_URL}`,
    '',
    'Each *.light file here is worked out from OpenStreetMap data. How is',
    'apps/web/tools/light/ in the On Your Left source, whose light:bake command',
    'makes these files again; apps/web/src/game/light-file.ts documents the format.',
    '',
  ].join('\n');
}

export async function main(args: readonly string[]): Promise<number> {
  const asked = lightAsked(args);
  if (asked === undefined) {
    console.error(USAGE);
    return 2;
  }
  const { route } = asked;
  const tool = blenderVersion();
  const started = performance.now();
  const took = (): string => `${((performance.now() - started) / 1000).toFixed(0)} s`;
  const profile = routeOf(route);
  const archive = corridorArchiveFrom(archiveSource(PUBLISHED_BASEMAP_URL));
  const { corridor, identity } = await corridorOf(route, profile, archive);
  const scene = await lightScene(route, profile, corridor, identity, asked.metres);
  console.log(
    `${route}: ${String(scene.crowns.length)} plants, ${String(scene.boxes.length)} models and ` +
      `${String(scene.prisms.length)} mapped buildings, gathered by ${took()}`,
  );
  const work = mkdtempSync(join(tmpdir(), 'oyl-light-'));
  let files: readonly LightBlockFile[];
  try {
    files = lightBlocks(lightSquares(scene, bakeLight(scene, work, asked.threads)));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  const written = new Map<string, Uint8Array | string>([
    [join(INDEXES, `${route}.json`), indexText(scene, files, tool)],
    [join(PUBLIC, 'light', route, 'LICENCE.txt'), licenceText(route)],
    ...files.map((file) => {
      const entry = { ...file, bytes: file.bytes.length, digest: file.sha256.slice(0, 12) };
      return [join(PUBLIC, lightBlockUrl(route, entry, '')), file.bytes] as const;
    }),
  ]);
  const bytes = files.reduce((sum, file) => sum + file.bytes.length, 0);
  const metres = Math.min(asked.metres ?? profile.totalDistance, profile.totalDistance);
  console.log(
    `${tool}; ${String(files.length)} files, ${String(bytes)} bytes for ${metres.toFixed(0)} m ` +
      `(${((bytes / metres) * 1000).toFixed(0)} a kilometre), in ${took()}`,
  );
  if (asked.check) {
    const differ = [...written].filter(
      ([path, content]) => !existsSync(path) || !readFileSync(path).equals(Buffer.from(content)),
    );
    for (const [path] of differ) console.error(`differs: ${path}`);
    return differ.length === 0 ? 0 : 1;
  }
  rmSync(join(PUBLIC, 'light', route), { recursive: true, force: true });
  mkdirSync(join(PUBLIC, 'light', route), { recursive: true });
  mkdirSync(INDEXES, { recursive: true });
  for (const [path, content] of written) writeFileSync(path, content);
  return 0;
}
