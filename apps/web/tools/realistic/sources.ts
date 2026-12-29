// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Where every realistic asset comes from, and what it becomes — #430.
 *
 * ## The rule this file exists for
 *
 * [ADR 0026](../../../../docs/adr/0026-realistic-game-world.md) D-5: **a derived
 * asset is reproducible from a recorded input by a committed script.** ADR 0022
 * D-1 required that `ASSETS.toml`'s `source` and `sha256` describe the same
 * file, and a decimated tree breaks that by construction. So the property is
 * restated for a derived file rather than abandoned:
 *
 * - {@link SOURCES} names every upstream input — the page that states its
 *   licence, the phrase that page has to carry, and the files taken from it;
 * - `inputs.lock.json` beside this file records what was actually downloaded —
 *   each file's URL, size and SHA-256, and the date its licence was read;
 * - {@link OUTPUTS} names every file the product ships, the input it came
 *   from, and the committed script that made it;
 * - `ASSETS.toml` carries the output's own digest and, for a derived one, the
 *   input's page, {@link inputDigest} of its locked files, the script and the
 *   pinned tool. `provenance.test.ts` holds all four to each other.
 *
 * ## The licence is read off the asset's OWN page, at download time
 *
 * A marketplace label is not a grant (#369's rejection table). Every source
 * names the page that states the licence for that one asset and the phrase that
 * must be on it; `fetch-assets.ts` reads the page and refuses the asset before
 * a byte of it is written unless {@link licenceVerdict} keeps it.
 *
 * ⚠️ **No Mixamo, refused by host rather than by omission** — Adobe's terms bar
 * redistributing the raw character, and a public repository and an APK both
 * do.
 *
 * ## The list of sources is the boundary, and it is written here
 *
 * [ADR 0049](../../../../docs/adr/0049-open-asset-sources-for-the-realistic-world.md)
 * D-10 is the whole list since #1275, and it supersedes ADR 0026 D-4's:
 * {@link ADMITTED_SOURCES} and {@link BARRED_SOURCES} are that table, row for
 * row, and `admitted-sources.test.ts` reads the ADR and holds the two to each
 * other. {@link admission} is what the lists decide about one URL, and
 * `realistic:fetch` asks it of every URL it requests — a licence page and each
 * file, including the ones Poly Haven's API resolves — before the request is
 * made, so a source from anywhere else is refused by the pipeline, not only by
 * a reviewer. {@link licenceVerdict} asks it of the addresses a source declares.
 * (Since #1278 a redirect is not followed by `fetch` on its own: each request
 * is made with `redirect: 'manual'`, and every address a redirect points to is
 * asked of {@link admission} too, before it is requested — at most
 * `MAXIMUM_REDIRECTS` of them; see `fetch-assets.ts`.)
 * ⚠️ **A new source is a superseding ADR, not a row added here** (ADR 0026 D-4,
 * which ADR 0049 keeps).
 *
 * ⚠️ **ambientCG is one of them since #1274, and it is no new host**: D-10's
 * table admits it, as ADR 0026 D-4's did, for PBR materials, and until #1274
 * nothing here read it. Its origin is {@link ambientCg}; what its asset's own page has to say,
 * and which of its assets are refused however their page reads, is
 * {@link ambientCgVerdict}.
 *
 * ⚠️ **And since #1283 some trees are GENERATED** (ADR 0049 D-1): made by the
 * pinned {@link PINNED_EZ_TREE} from the seed and parameters in
 * `generated-trees.ts`, wearing ambientCG's bark and leaves. Their recipe is
 * `generated`; their recorded input is those numbers' digest with the
 * ambientCG files' ({@link generatedInputDigest}).
 *
 * Pure: no file, no network. The two scripts beside it do the I/O.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  REALISTIC_BICYCLE,
  realisticBicycleMapFiles,
  REALISTIC_RIDER,
  REALISTIC_RIDER_FEMALE,
  REALISTIC_RIDER_MAPS,
  REALISTIC_RIDER_PACK,
  RIDER_PACK_PHASES,
  RIDER_PACK_TRIANGLES,
  REALISTIC_STRUCTURE_SURFACES,
  REALISTIC_WORDMARK,
  REALISTIC_HOUSE_ATLAS,
  REALISTIC_CYCLIST,
  REALISTIC_PEOPLE,
  REALISTIC_ROADSIDE_MODEL_NAMES,
  REALISTIC_ROADSIDE_MODELS,
  REALISTIC_CHAIN_LINK,
  REALISTIC_DELIVERY_CAR,
  REALISTIC_DELIVERY_CAR_ATLAS,
  REALISTIC_DOWNTOWN_KIT,
  REALISTIC_FIELD_LIFE,
  REALISTIC_BARE_TREES,
  REALISTIC_SIGN_ATLAS,
  REALISTIC_GROUND_COVER_ATLAS,
  REALISTIC_GROWN_BARK,
  REALISTIC_GROWN_LEAVES,
  houseModelFile,
  type HouseModelId,
  type RoadsideModel,
  type TOWN_STRUCTURE_SURFACES,
} from '../../src/game/realistic-assets';
import {
  WORDMARK_CREATOR,
  WORDMARK_MODIFIED_WORDS,
  WORDMARK_READ,
  WORDMARK_SCRIPT,
  WORDMARK_SOURCE,
  WORDMARK_SOURCE_SHA256,
  WORDMARK_SOURCE_WORDS,
  WORDMARK_URL,
} from '../brand/game-wordmark';
import {
  JERSEY_MARK_CREATOR,
  JERSEY_MARK_SOURCE_WORDS,
  JERSEY_MARK_URL,
} from '../brand/jersey-mark';
import { AERO_BIKE_TRIANGLES } from '../../src/game/realistic-budget';
import { OBSTACLE_KINDS } from '../../src/game/delivery/obstacles';
import {
  KIT_ATLAS_PIXELS,
  KIT_CELLS,
  KIT_GUTTER_PIXELS,
  KIT_PIECES,
  KIT_PIXELS_PER_METRE,
  type KitCell,
  type KitPiece,
} from '../../src/game/facade-kit';
import {
  COVER_ATLAS_COLUMNS,
  COVER_ATLAS_ROWS,
  COVER_TILE_METRES,
  COVER_TILE_PIXELS,
  COVER_TILES,
  COVER_WIDE_TILES,
} from '../../src/game/ground-cover';
import {
  BALE_SIZE,
  FIELD_LIFE_LENGTH_METRES,
  FIELD_LIFE_NODES,
  FIELD_LIFE_SHAPE_TRIANGLES,
  type FieldLifeNode,
} from '../../src/game/field-life-shapes';

import {
  GENERATED_SPECIES,
  GENERATED_TREES,
  runNumbersDigest,
  speciesOf,
  type GeneratedLevel,
  type GeneratedSpecies,
  type GeneratedTree,
  type RunPaths,
} from './generated-trees';

import { BARE_TREES_WORDS, bareTreesDigest } from './draw-bare-trees';
import { drawSignAtlas, SIGN_ATLAS_WORDS, signAtlasDigest } from './draw-sign-atlas';
import { GROWN_BARK_NAMES } from '../../src/game/grown-maps';
import {
  drawGrownMap,
  GROWN_MAP_WORDS,
  grownMapDigest,
  type GrownMapKind,
  type GrownSubject,
} from './draw-grown-maps';

/**
 * The licences a realistic asset may carry: the two ADR 0026 D-4 admits under
 * `apps/`, and `MIT` for the one library of people ADR 0121 D-1 admits — no
 * other source of files is under it (`admitted-sources.test.ts`).
 */
export type KeptLicence = 'CC0-1.0' | 'CC-BY-4.0' | 'MIT';

/** One row of ADR 0049 D-10's **In** table, or of a superseding ADR's addition to it (ADR 0085, ADR 0099, ADR 0121). */
export interface AdmittedSource {
  /** The source, as the ADR's table names it. */
  readonly name: string;
  /**
   * The licence its row states. A GENERATOR's `MIT` is its own and not its
   * output's, which is this repository's (ADR 0049 D-1); the people's library
   * is the one source of FILES under it (ADR 0121 D-1).
   */
  readonly licence: KeptLicence;
  /** The decision that admits it. */
  readonly decidedBy: string;
  /**
   * `files`: its files are downloaded, pinned and derived from (ADR 0026 D-5).
   * `generator`: a deterministic tool run from committed parameters — its
   * version, seed and parameters are the recorded input (ADR 0049 D-1, D-2).
   */
  readonly kind: 'files' | 'generator';
  /**
   * Where its licence pages and files are read from: a URL is this source's
   * when it starts with one of these. Each ends at a path boundary, so a
   * look-alike host cannot match. Empty where this pipeline reads nothing from
   * it yet — the pull request that adopts an asset adds the page it read, and
   * that is a fact about an admitted source, not a new one (ADR 0049 D-11).
   */
  readonly prefixes: readonly string[];
}

/**
 * The Quaternius kit pages the pipeline may read — #3251, ADR 0099 D-1: the
 * building and railway kits it names for #3251 and #3253, each page read on
 * 2026-11-26 with *"License CC0"* in its details panel and a link to the CC0
 * 1.0 deed. Each is a page's whole address: {@link admission} matches an
 * address ending `.html` exactly, never as a prefix, so an archive beside a
 * page, a page with a query, and a kit not listed here are all refused.
 *
 * ⚠️ **A page here is admitted to be READ, not adopted.** No file of any of
 * these kits is in the repository. Each kit's download is a folder on another
 * host, which this list does not admit, and which answered an anonymous
 * request *"Quota exceeded"* on 2026-11-26: a kit is taken as an archive the
 * owner places, pinned by its digest, as the house models' and the cars' are.
 * Adding a kit is reading its page on the day and adding its address here.
 *
 * #3286: and the Farm Animal Pack's, read on 2026-11-28 with the same
 * *"License CC0"* line, for the cows and sheep in the fields (the owner's
 * ruling of 2026-11-28 on #3384). Its archive is the one this list's note
 * describes: taken through the pack's itch.io page, pinned by its digest.
 */
export const QUATERNIUS_KIT_PAGES: readonly string[] = [
  'https://quaternius.com/packs/buildings.html',
  'https://quaternius.com/packs/downtowncitymegakit.html',
  'https://quaternius.com/packs/farmanimal.html',
  'https://quaternius.com/packs/farmbuildings.html',
  'https://quaternius.com/packs/modulartrain.html',
  'https://quaternius.com/packs/simplebuildings.html',
  'https://quaternius.com/packs/ultimatetexturedbuildings.html',
];

/**
 * Microsoft's Rocketbox library at the one commit it was read at — #5034, ADR
 * 0121 D-1. ⚠️ **Never cloned**: the repository is four gigabytes, and
 * {@link ROCKETBOX_FILES} names the ones that are read.
 */
export const ROCKETBOX_COMMIT = '0943055db6ec570bcef9f2c8b41c9e5467c808f9';
const ROCKETBOX_RAW = `https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/${ROCKETBOX_COMMIT}`;

/**
 * Every source a realistic asset may come from — ADR 0049 D-10's **In** table,
 * which supersedes ADR 0026 D-4's. ⚠️ **Admitted is not adopted**: #1275 added
 * no asset, and each adoption is its own issue, measured on the tablet.
 */
export const ADMITTED_SOURCES: readonly AdmittedSource[] = [
  {
    name: 'Poly Haven',
    licence: 'CC0-1.0',
    decidedBy: 'ADR 0026 D-4',
    kind: 'files',
    prefixes: [
      'https://polyhaven.com/',
      'https://api.polyhaven.com/',
      // Where api.polyhaven.com's /files answer points: the files themselves.
      'https://dl.polyhaven.org/',
    ],
  },
  {
    name: 'ambientCG',
    licence: 'CC0-1.0',
    decidedBy: 'ADR 0026 D-4',
    kind: 'files',
    prefixes: [
      'https://ambientcg.com/',
      'https://docs.ambientcg.com/',
      // #1278: where an asset page's own download link, `ambientcg.com/get?file=`,
      // redirects — measured 2026-10-20 as a 302 to this path. The page itself
      // serves its images from the same operator's `acg-media.` host.
      'https://acg-download.struffelproductions.com/file/ambientCG-Web/download/',
    ],
  },
  {
    // ADR 0026's 2026-09-28 amendment: MakeHuman's own CC0 system assets pack,
    // by the author `makehuman_system`, is under this row.
    name: 'MakeHuman’s own files',
    licence: 'CC0-1.0',
    decidedBy: 'ADR 0026 D-4',
    kind: 'files',
    prefixes: [
      'https://raw.githubusercontent.com/makehumancommunity/makehuman/',
      'https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html',
      'https://files.makehumancommunity.org/asset_packs/makehuman_system_assets/',
    ],
  },
  {
    // The stylised world's models: committed verbatim, never through this
    // pipeline. #2540: the realistic world's car, the Car Kit's sedan, read
    // through it -- its page, which states the licence; its archive is the
    // owner's own download (ADR 0049's amendment of 2026-11-12).
    name: 'Kenney',
    licence: 'CC0-1.0',
    decidedBy: 'ADR 0026 D-4',
    kind: 'files',
    prefixes: ['https://kenney.nl/assets/'],
  },
  {
    // Verified per asset under ADR 0023, wherever it is hosted. #1585 adopts
    // the house models from Sketchfab: each model's public record, read for
    // its licence, and its own page, which its credit links. No file is
    // downloaded from either -- the owner placed each archive by hand.
    name: 'An individual model under CC-BY-4.0',
    licence: 'CC-BY-4.0',
    decidedBy: 'ADR 0026 D-4',
    kind: 'files',
    prefixes: ['https://api.sketchfab.com/v3/models/', 'https://sketchfab.com/3d-models/'],
  },
  {
    name: 'EZ-Tree’s output',
    licence: 'MIT',
    decidedBy: 'ADR 0049 D-1',
    kind: 'generator',
    prefixes: ['https://github.com/dgreenheck/ez-tree/'],
  },
  {
    name: 'The Base Mesh',
    licence: 'CC0-1.0',
    decidedBy: 'ADR 0049 D-3',
    kind: 'files',
    prefixes: ['https://www.thebasemesh.com/'],
  },
  {
    name: 'Blender Studio Human Base Meshes',
    licence: 'CC0-1.0',
    decidedBy: 'ADR 0049 D-4',
    kind: 'files',
    prefixes: [
      'https://www.blender.org/download/demo-files/',
      'https://www.blender.org/download/demo/asset-bundles/human-base-meshes/',
    ],
  },
  {
    // Per asset: the pose's OWN row on the pack's page has to read CC0.
    name: 'MakeHuman community cyclist poses',
    licence: 'CC0-1.0',
    decidedBy: 'ADR 0049 D-6',
    kind: 'files',
    prefixes: [
      'https://static.makehumancommunity.org/assets/assetpacks/poses02.html',
      'https://files.makehumancommunity.org/asset_packs/poses02/',
    ],
  },
  {
    // #2847: ADR 0085 adds this row to ADR 0049 D-10's In table, for the
    // realistic world's cars. Its archive is the owner's own download through
    // the pack's page, as Kenney's Car Kit's was (no script fetches it).
    name: 'GGBotNet’s PSX Style Cars',
    licence: 'CC0-1.0',
    decidedBy: 'ADR 0085 D-1',
    kind: 'files',
    // The author's own itch.io pages: the pack's page states its licence.
    prefixes: ['https://ggbot.itch.io/'],
  },
  {
    // #3250: ADR 0099 D-1 adds this row and the next. Per kit: the kit's OWN
    // page has to read CC0, never QAL.
    //
    // #3251: its address is each kit page that was READ, by its whole
    // address, and nothing else under `/packs/` (`QUATERNIUS_KIT_PAGES`).
    // The row was first written as that directory, which also admitted an
    // archive placed in it and every kit nobody had read. D-1 admits *"a kit
    // whose own page was read on the day and states CC0"* and says *"no
    // archive address is admitted"*: an adoption adds the one it downloaded
    // from, or pins an archive the owner placed (ADR 0049 D-11).
    //
    // #3334: and the author's own itch.io pages, as the cars' row has
    // GGBotNet's: the Downtown City MegaKit's page there, which its kit page
    // links (*"View on itch.io"*), is where its archive is offered, and the
    // owner's download came through it. An address of an admitted source, a
    // fact ADR 0049 D-11 lets an adoption add. It is the page the placed
    // archive's records cite; the licence is still read on the kit's page
    // under `/packs/`. No archive address is admitted, and no script fetches
    // the archive (`DOWNTOWN_KIT_SOURCE`).
    name: 'Quaternius, a kit whose own page states CC0',
    licence: 'CC0-1.0',
    decidedBy: 'ADR 0099 D-1',
    kind: 'files',
    prefixes: [...QUATERNIUS_KIT_PAGES, 'https://quaternius.itch.io/'],
  },
  {
    // Verified per asset, as the CC-BY-4.0 row is. No address yet: Sketchfab's
    // record and page addresses are that row's, and the pull request that
    // adopts a CC0 model adds the page it read (ADR 0049 D-11).
    name: 'An individual model under CC0-1.0',
    licence: 'CC0-1.0',
    decidedBy: 'ADR 0099 D-1',
    kind: 'files',
    prefixes: [],
  },
  {
    // #5034: the people beside the road, and how they move. The one commit
    // that was read, and nothing else of the library's repository.
    name: 'Microsoft’s Rocketbox library',
    licence: 'MIT',
    decidedBy: 'ADR 0121 D-1',
    kind: 'files',
    prefixes: [`${ROCKETBOX_RAW}/`],
  },
];

/** One row of ADR 0049 D-10's **Out** table. */
export interface BarredSource {
  /** What is out, as the ADR's table names it. */
  readonly name: string;
  /** The decision that bars it. */
  readonly decidedBy: string;
  /** Why, in the words a refusal prints. */
  readonly why: string;
  /**
   * The hosts it is refused by, each with its subdomains. Empty where what is
   * barred is a licence term or a way of making, which no host identifies:
   * those are refused by {@link licenceVerdict}'s reading of the page, or by
   * review of the asset's own page (ADR 0049 D-2).
   */
  readonly hosts: readonly string[];
}

/** Everything that stays out, whatever the convenience — ADR 0049 D-10's **Out** table. */
export const BARRED_SOURCES: readonly BarredSource[] = [
  {
    name: 'Mixamo',
    decidedBy: 'ADR 0026 D-4',
    why: 'its terms forbid redistributing the raw files, and a public repository is redistribution',
    hosts: ['mixamo.com'],
  },
  {
    name: 'Quixel Megascans and the Fab Standard licence',
    decidedBy: 'ADR 0026 D-4',
    why: 'not an open licence',
    hosts: [],
  },
  {
    name: 'Sketchfab’s Standard licence',
    decidedBy: 'ADR 0026 D-4',
    why: 'not an open licence',
    hosts: [],
  },
  {
    name: 'Anything non-commercial, no-derivatives or share-alike',
    decidedBy: 'ADR 0026 D-4',
    why: 'an asset is CC0-1.0 or CC-BY-4.0 and nothing else',
    hosts: [],
  },
  {
    name: 'Non-commercial motion capture sets',
    decidedBy: 'ADR 0049 D-9',
    why: 'a non-commercial grant, whatever the data',
    hosts: [],
  },
  {
    name: 'MB-Lab characters',
    decidedBy: 'ADR 0049 D-9',
    why: 'its characters carry neither CC0-1.0 nor CC-BY-4.0',
    hosts: [],
  },
  {
    name: 'Anything AI-generated',
    decidedBy: 'ADR 0049 D-2',
    why: 'the output of a trained generative model, however it is labelled',
    hosts: [],
  },
  {
    name: 'The cyclist motion capture set’s data',
    decidedBy: 'ADR 0049 D-5',
    why: 'it is a reference to read, and none of its data is fetched or committed',
    hosts: ['zenodo.org'],
  },
  {
    name: 'A downloaded bicycle',
    decidedBy: 'ADR 0049 D-8',
    why: 'the bicycle is built from numbers (#369)',
    hosts: [],
  },
];

/** What the two lists decide about one URL. */
export type Admission =
  | { readonly admitted: true; readonly source: AdmittedSource }
  | { readonly admitted: false; readonly reason: string };

/**
 * Whether a URL may be read by the pipeline: barred hosts first, then the
 * admitted prefixes, and anything else refused — the list is the boundary, so
 * "not named" is a refusal and never a judgement (ADR 0026 D-4, ADR 0049 D-11).
 *
 * `as` says what the URL is for. A **generator** row (EZ-Tree) admits its
 * licence page and nothing it hosts: its bundled images are not taken (ADR
 * 0049 D-1), so no file is read from it. A URL that is not in the form `fetch`
 * would request (`..`, `%2e%2e`, a default port) is refused, because the prefix
 * test reads the string and the server reads the normalised address; a prefix
 * that names a page (`.html`) matches that page alone.
 */
export function admission(url: string, as: 'licence' | 'file' = 'file'): Admission {
  const { hostname, href } = new URL(url);
  const barred = BARRED_SOURCES.find((source) =>
    source.hosts.some((host) => hostname === host || hostname.endsWith(`.${host}`)),
  );
  if (barred !== undefined) {
    return {
      admitted: false,
      reason: `${hostname} is barred — ${barred.name}: ${barred.why} (${barred.decidedBy})`,
    };
  }
  const source =
    href !== url || /%2e/i.test(url)
      ? undefined
      : ADMITTED_SOURCES.find(
          (candidate) =>
            (as === 'licence' || candidate.kind === 'files') &&
            candidate.prefixes.some((prefix) =>
              prefix.endsWith('.html') ? url === prefix : url.startsWith(prefix),
            ),
        );
  if (source === undefined) {
    return {
      admitted: false,
      reason: `${url} is not from a source ADR 0049 D-10 admits — a new source is a superseding ADR, not a new row`,
    };
  }
  return { admitted: true, source };
}

/** Which of a Poly Haven asset's files to take. */
export type PolyHavenSelection =
  | { readonly type: 'hdri'; readonly resolution: string }
  | {
      readonly type: 'texture';
      readonly resolution: string;
      readonly maps: readonly string[];
    }
  | {
      readonly type: 'model';
      readonly resolution: string;
      /**
       * Named maps besides the files its glTF includes — #1274: the chain-link
       * fence's `wire_opacity`, which its glTF names inside the wire's colour
       * map's title but does not include. The keys of Poly Haven's
       * `/files/{id}` answer, taken as JPEG at `resolution`, as `maps` takes
       * them.
       */
      readonly maps?: readonly string[];
    }
  /**
   * Named maps of an asset of any kind and none of its geometry — #1294: a
   * model's twig atlas and bark, for a generated tree to wear. `maps` are the
   * keys of Poly Haven's `/files/{id}` answer (`twig_alpha`), which for a
   * model are not among the files its glTF includes.
   */
  | { readonly type: 'maps'; readonly resolution: string; readonly maps: readonly string[] };

/** A file named by URL rather than by an API. */
export interface FixedFile {
  readonly path: string;
  readonly url: string;
  /** A phrase the file itself must contain — MakeHuman's mesh states its own licence. */
  readonly mustContain?: string | undefined;
}

/**
 * One file taken out of an archive — #623: MakeHuman's CC0 system assets pack
 * is published as ONE zip, and the rider reads six of its files.
 */
export interface ArchiveMember {
  /** The path inside the archive, and under `build/raw/<id>/`. */
  readonly path: string;
  /**
   * The asset it belongs to, as the pack's own page lists it: its type column
   * and its name. {@link systemAssetVerdict} reads that asset's OWN row.
   */
  readonly asset: { readonly type: string; readonly name: string };
  /** A phrase the file itself must contain, where it is text. */
  readonly mustContain?: string | undefined;
}

/** One upstream asset, before its files are resolved. */
export interface AssetSource {
  /** A stable name: the directory under `build/raw/` and the key in the lock. */
  readonly id: string;
  /** The page that states this asset's licence, and the `input` `ASSETS.toml` records. */
  readonly licencePage: string;
  /** What that page has to say, verbatim. */
  readonly licencePhrase: string;
  readonly licence: KeptLicence;
  /**
   * Who made it, where the source does not say so through an API. A Poly Haven
   * asset's authors are read from `api.polyhaven.com/info/{id}` at download
   * time and recorded in the lock instead — typed here, two of them were wrong.
   */
  readonly author?: string;
  readonly origin:
    | { readonly from: 'polyhaven'; readonly select: PolyHavenSelection }
    | { readonly from: 'urls'; readonly files: readonly FixedFile[] }
    | {
        /** An archive downloaded whole, pinned by its digest, and only `members` taken out. */
        readonly from: 'archive';
        readonly url: string;
        readonly members: readonly ArchiveMember[];
      }
    | {
        /**
         * #1585: a model whose host serves its download only to an account
         * (Sketchfab answers `401` without one, the wall #369 recorded), so
         * the OWNER downloaded the archive with their own account and placed
         * it under `build/raw/<id>/` by hand. Nothing here fetches it: the
         * lock pins its digest, `realistic:fetch` refuses an archive that is
         * absent or not that digest, and only `members` are taken out. The
         * licence is still read off the model's own public record, without
         * credentials ({@link sketchfabVerdict}).
         *
         * #2540: and Kenney's Car Kit, whose zip comes only from a signed
         * link a browser is handed (an automated request answers `403`): the
         * owner had it downloaded through Kenney's own page. With no
         * `sketchfab` record, its licence is read off that page's own words,
         * as any other source's is.
         */
        readonly from: 'placed';
        /** Where the owner downloaded it, as its records name it: `Sketchfab`, `Kenney`. */
        readonly host: string;
        /** The issue the owner placed it for, which its records cite. */
        readonly issue: number;
        /**
         * Who downloaded it, where it was not the owner — #3384's review: the
         * Farm Animal Pack was downloaded by the agent working the pull
         * request, under the owner's ruling. Only the who: its record reads
         * *"downloaded by"* and this (#3475). Absent: the owner.
         */
        readonly downloadedBy?: string;
        /** The archive's file name, under `build/raw/<id>/`. */
        readonly archive: string;
        /** The model's own page: the link its credit gives. */
        readonly page: string;
        /** The files taken out of the archive. */
        readonly members: readonly Pick<ArchiveMember, 'path' | 'mustContain'>[];
        /** What the model's public record must say it is, where it is a Sketchfab model. */
        readonly sketchfab?: {
          readonly uid: string;
          readonly username: string;
          readonly title: string;
        };
      }
    | {
        /**
         * An ambientCG asset — #1274: the one archive ambientCG publishes for
         * it at `attribute`, downloaded whole and pinned by its digest, and
         * only `maps` taken out. {@link ambientCgArchive} says which files.
         */
        readonly from: 'ambientcg';
        /** The size and format ambientCG names the archive by: `1K-JPG`. */
        readonly attribute: string;
        /** The maps taken, as ambientCG names them: `Color`, `NormalGL`. */
        readonly maps: readonly string[];
      };
}

/**
 * MakeHuman's repository, pinned to one commit so the mesh, skeleton and
 * weights are the ones every later run reads. #457 read it on 2026-09-22.
 */
export const MAKEHUMAN_COMMIT = 'a8bc2d54ff0ac92e78ff71431b1023eda42bf482';
const MAKEHUMAN_RAW = `https://raw.githubusercontent.com/makehumancommunity/makehuman/${MAKEHUMAN_COMMIT}`;

/**
 * The MakeHuman targets the rider's build is made from — #623. Their weights
 * are `blender/process_rider.py` §`macro_targets`, MakeHuman's own macro
 * arithmetic over its own sliders; this is which files that arithmetic names at
 * the build `process_rider.py` §`BUILD` states, and the run fails if it names
 * one this list does not fetch.
 */
export const RIDER_BUILD_TARGETS: readonly string[] = [
  ...['female', 'male'].flatMap((sex) => [
    ...['averagemuscle', 'maxmuscle'].flatMap((muscle) =>
      ['averageweight', 'minweight'].map(
        (weight) => `universal-${sex}-young-${muscle}-${weight}.target`,
      ),
    ),
    ...['african', 'asian', 'caucasian'].map((ethnic) => `${ethnic}-${sex}-young.target`),
  ]),
  // #2839's second round: the female rider's figure — `rider_kit.py`'s
  // BREAST_SIZE and BREAST_FIRMNESS, by MakeHuman's own breast arithmetic at
  // her build (the cups and firmnesses a weight above nothing names), and its
  // FIGURE_TARGETS. A name with a directory is under `targets/`, from the same
  // commit; one without is a macro target, under `targets/macrodetails/`.
  ...['averagemuscle', 'maxmuscle'].flatMap((muscle) =>
    ['averageweight', 'minweight'].flatMap((weight) =>
      ['maxcup-averagefirmness', 'maxcup-maxfirmness', 'averagecup-maxfirmness'].map(
        (shape) => `breast/female-young-${muscle}-${weight}-${shape}.target`,
      ),
    ),
  ),
  ...[
    'torso/torso-scale-horiz-decr',
    'hip/hip-scale-horiz-incr',
    'stomach/stomach-pregnant-decr',
    'neck/neck-scale-horiz-decr',
    'chin/chin-width-decr',
    'chin/chin-bones-decr',
    'chin/chin-prominent-decr',
    'eyebrows/eyebrows-trans-backward',
  ].map((name) => `${name}.target`),
];

/**
 * MakeHuman's CC0 system assets pack — #623, and ADR 0026's 2026-09-28
 * amendment: the owner's ruling that MakeHuman's own asset packs come from the
 * same author under the same CC0 grant as the pinned repository, and so fall
 * under D-4's existing MakeHuman row.
 *
 * - **Its page** lists every asset the pack holds with its author and licence;
 *   {@link systemAssetVerdict} reads the row of EACH asset taken, and refuses
 *   one whose author is not `makehuman_system` or whose licence is not CC0.
 *   ⚠️ The site's other skin and eyebrow packs ("Skins 01/02", "Eyebrows 01")
 *   are by community authors — Mindfront, MargaretToigo and others, read
 *   2026-09-28 — and are NOT taken: the ruling's premise, the same author, is
 *   false of them.
 * - **Its archive** is the one file downloaded, pinned by its SHA-256 in the
 *   lock with each member taken out of it.
 * - **Each member that is text** states the same CC0 release, in the same
 *   words and with the same copyright holders, as the repository's `base.obj`.
 */
export const SYSTEM_ASSETS_PAGE =
  'https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html';
export const SYSTEM_ASSETS_ARCHIVE =
  'https://files.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip';
/** The sentence every MakeHuman asset file's header carries — the repository's `base.obj` too. */
const MAKEHUMAN_CC0_HEADER = 'This asset was explicitly released as CC0 in september 2020';

/**
 * Whether one asset on a MakeHuman asset pack's page is CC0 and MakeHuman's
 * own — #623. The page is a table, one `<tr>` an asset: its type, a
 * thumbnail, its name, its author, its source and its licence. Only a row
 * whose type and name are exactly the asset's is read, so another asset's
 * CC0 cannot vouch for this one.
 */
export function systemAssetVerdict(
  pageHtml: string,
  asset: { readonly type: string; readonly name: string },
): LicenceVerdict {
  const text = (cell: string): string =>
    cell
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const rows = pageHtml.split(/<tr\b/i).slice(1);
  for (const row of rows) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((match) =>
      text(match[1] ?? ''),
    );
    if (cells.length < 6 || cells[0] !== asset.type || cells[2] !== asset.name) continue;
    if (cells[3] !== 'makehuman_system') {
      return {
        kept: false,
        reason: `${asset.type} ${asset.name}: its author is ${cells[3] ?? 'nobody'}, not MakeHuman's own makehuman_system`,
      };
    }
    if (cells[5] !== 'CC0') {
      return {
        kept: false,
        reason: `${asset.type} ${asset.name}: its own entry reads ${cells[5] ?? 'nothing'}, not CC0`,
      };
    }
    return {
      kept: true,
      licence: 'CC0-1.0',
      evidence: `${asset.type} ${asset.name} makehuman_system CC0`,
    };
  }
  return {
    kept: false,
    reason: `${asset.type} ${asset.name}: the pack's page lists no such asset`,
  };
}

/** What Poly Haven's page for an asset says in its structured data, verbatim. */
const POLY_HAVEN_PHRASE = 'CC0 1.0 Universal - public domain dedication, no attribution required';

function polyHaven(id: string, select: PolyHavenSelection): AssetSource {
  return {
    id,
    licencePage: `https://polyhaven.com/a/${id}`,
    licencePhrase: POLY_HAVEN_PHRASE,
    licence: 'CC0-1.0',
    origin: { from: 'polyhaven', select },
  };
}

/**
 * What every ambientCG asset's own page says of its licence, verbatim — read
 * on 2026-10-12 at `ambientcg.com/view?id=Rock026`.
 */
export const AMBIENTCG_PHRASE = 'All assets are released under the Creative Commons CC0 license';

/**
 * How an ambientCG asset may have been made, as its own page's "Technique"
 * names it, for the pipeline to take it — #1274.
 *
 * ADR 0026 D-4 bars anything **marked or known to be AI-generated**, and
 * ambientCG says of each asset how its maps were made. Read on 2026-10-12, its
 * pages name five techniques:
 *
 * | The page's "Technique" | What the page says of it | |
 * |---|---|---|
 * | `Surface Photogrammetry` | "Photogrammetry is used to create a highly accurate height map for the surface." | **kept** |
 * | `Photometric Stereo` | "Light from multiple angles is used to create a more accurate approximation of the height map for the surface." | **kept** |
 * | `Approximation` | "The height profile of the surface is approximated from the color." | refused |
 * | `Prodedural` (the site's spelling) | "Procedural/algorithmic techniques are used to create a surface." | refused |
 * | `Other/Unknown` | "(no description)" | refused |
 *
 * The two kept are MEASURED from a real surface. `Approximation` is refused
 * because the page does not say what approximates the height from the colour,
 * and until that is known it cannot be shown not to be a trained model — #1274
 * item 4. `Other/Unknown` is refused for the same reason, in the page's own
 * words. Both follow ADR 0049 D-2: a page that says "approximated" is read
 * until it is known which kind it is, and an asset whose making cannot be
 * established is treated as barred. `Prodedural` stays refused, and no longer
 * as a class: ADR 0049 D-2 rules that a deterministic tool run from committed
 * parameters is NOT AI-generated, and also that the test is how the asset was
 * made, not what its page calls it — the pull request that takes one shows
 * the making. The page's one sentence does not show it, and #1274 takes no
 * such asset, so adding the technique here is the work of the issue that does.
 *
 * ⚠️ **A list of what is kept, not of what is refused**, so a technique
 * ambientCG adds later is refused until somebody reads what it means.
 */
export const AMBIENTCG_TECHNIQUES_KEPT: readonly string[] = [
  'Surface Photogrammetry',
  'Photometric Stereo',
];

/**
 * One ambientCG asset — #1274: its id, the archive it is published in at
 * `attribute`, and the maps taken out of that archive.
 *
 * - **Its page** is `ambientcg.com/view?id=<id>`, the asset's own, which
 *   states the licence ({@link AMBIENTCG_PHRASE}), how the asset was made and
 *   which archives it is published in. {@link ambientCgVerdict} reads all three.
 * - **Its author** is recorded as ambientCG: the site publishes its own work,
 *   and an asset's page names no other author.
 */
function ambientCg(id: string, attribute: string, maps: readonly string[]): AssetSource {
  return {
    id,
    licencePage: `https://ambientcg.com/view?id=${id}`,
    licencePhrase: AMBIENTCG_PHRASE,
    licence: 'CC0-1.0',
    author: 'ambientCG',
    origin: { from: 'ambientcg', attribute, maps },
  };
}

/** An archive downloaded whole, and the files taken out of it. */
export interface ArchiveToRead {
  /** The archive's own file name: under `build/raw/<id>/`, and its path in the lock. */
  readonly name: string;
  readonly url: string;
  readonly members: readonly Pick<ArchiveMember, 'path' | 'mustContain'>[];
}

/**
 * The archive an ambientCG asset is published in, and the files taken out of
 * it — #1274. ambientCG names both by the asset's id and the attribute:
 * `Rock026_1K-JPG.zip` holds `Rock026_1K-JPG_Color.jpg`.
 *
 * ⚠️ **The archive is what the lock pins**, as it is for MakeHuman's pack
 * (#623): ambientCG publishes no digest of its own and serves the file through
 * a redirect, so the SHA-256 of the bytes that arrived is the only statement
 * of what they were. Measured on 2026-10-12: two downloads of
 * `Rock026_1K-JPG.zip`, minutes apart, were the same bytes.
 */
export function ambientCgArchive(source: AssetSource): ArchiveToRead {
  if (source.origin.from !== 'ambientcg') {
    throw new Error(`${source.id}: not an ambientCG asset`);
  }
  const { attribute, maps } = source.origin;
  const stem = `${source.id}_${attribute}`;
  const extension = (attribute.split('-')[1] ?? '').toLowerCase();
  return {
    name: `${stem}.zip`,
    url: `https://ambientcg.com/get?file=${stem}.zip`,
    members: maps.map((map) => ({ path: `${stem}_${map}.${extension}` })),
  };
}

/** The archive a source is read out of, where it is one: MakeHuman's pack, or an ambientCG asset. */
export function archiveOf(source: AssetSource): ArchiveToRead | undefined {
  if (source.origin.from === 'ambientcg') return ambientCgArchive(source);
  if (source.origin.from !== 'archive') return undefined;
  const { url, members } = source.origin;
  const path = new URL(url).pathname;
  return { name: path.slice(path.lastIndexOf('/') + 1), url, members };
}

/**
 * The techniques an ambientCG asset's page names: the text of each entry of
 * its "Technique" block (`<div id="techniques">`), in the page's order.
 */
export function ambientCgTechniques(pageHtml: string): readonly string[] {
  const block = /\bid="techniques"[^>]*>([\s\S]*?)(?=<div\b[^>]*\bid="|$)/i.exec(pageHtml);
  if (block === null) return [];
  return [...(block[1] ?? '').matchAll(/<span\b[^>]*>([\s\S]*?)<\/span>/gi)]
    .map((match) => (match[1] ?? '').replace(/\s+/g, ' ').trim())
    .filter((technique) => technique !== '');
}

/**
 * Whether an ambientCG asset may be kept, given the text of its OWN page —
 * #1274. Three things, none of which a marketplace label gives:
 *
 * 1. **The page is this asset's**: it offers the very archive the pipeline is
 *    about to download. A page that does not — the site's front page, another
 *    asset's, this asset at a size it is not published in — is refused, so
 *    another page's CC0 sentence cannot vouch for this file.
 * 2. **The page states the licence** — {@link licenceVerdict}'s own checks:
 *    the phrase, no NC, ND or SA term, no barred host.
 * 3. **The page says how the asset was made, and every technique it names is
 *    one {@link AMBIENTCG_TECHNIQUES_KEPT} lists.** A page that names none is
 *    refused too: not known is not the same as measured.
 */
export function ambientCgVerdict(source: AssetSource, pageHtml: string): LicenceVerdict {
  const archive = ambientCgArchive(source);
  if (!pageHtml.includes(`href="${archive.url}"`)) {
    return {
      kept: false,
      reason: `${source.id}: ${source.licencePage} does not offer ${archive.name} — it is not this asset's own page, or the asset is not published at that size`,
    };
  }
  const stated = statedLicence(source, pageHtml);
  if (!stated.kept) return stated;
  const techniques = ambientCgTechniques(pageHtml);
  if (techniques.length === 0) {
    return {
      kept: false,
      reason: `${source.id}: ${source.licencePage} does not say how the asset was made`,
    };
  }
  const refused = techniques.find((technique) => !AMBIENTCG_TECHNIQUES_KEPT.includes(technique));
  if (refused !== undefined) {
    return {
      kept: false,
      reason: `${source.id}: its page says it was made by "${refused}", which is not one of ${AMBIENTCG_TECHNIQUES_KEPT.join(', ')} — ADR 0026 D-4 bars AI-generated material, and only an asset measured from a real surface is taken (#1274)`,
    };
  }
  return { ...stated, technique: techniques.join(', ') };
}

/**
 * The house models a mapped footprint may be drawn as — #1585, the owner's
 * ruling of 2026-10-22 on it: GildedAge's RVA set (twelve houses and duplexes
 * after Richmond, Virginia) and Orzechu's "Low-poly Old American brick
 * building with shop.", each CC-BY-4.0 on its own Sketchfab page.
 *
 * ⚠️ **Downloaded by the owner, not by this pipeline.** Sketchfab answers a
 * download `401` without an account (the wall #369 recorded), so the owner
 * downloaded each model's glTF archive with their own account on 2026-10-23
 * and the archives are placed under `build/raw/<id>/` by hand; no credential
 * is in this repository or used by any script ({@link AssetSource}'s `placed`).
 * The licence is read off each model's own public record, with none.
 *
 * ⚠️ **Their textures are admitted on the model's own grant** — ADR 0049's
 * amendment of 2026-10-23, the owner's ruling on #1585 — except the shop's
 * photograph of a real interior and the sign on its door, which
 * `blender/process_house_models.py` paints over before anything reads them.
 */
export const HOUSE_MODEL_SOURCES: readonly {
  readonly id: string;
  readonly uid: string;
  readonly title: string;
  readonly author: string;
  readonly username: string;
  readonly page: string;
  /**
   * The archive's pictures. The importer reads every one its glTF names, so
   * all are inputs; only the colour picture is baked into the atlas.
   */
  readonly textures: readonly string[];
}[] = [
  {
    id: 'old_american_brick_shop',
    uid: '3170993b67ee4e58b27d69d5877f71bd',
    title: 'Low-poly Old American brick building with shop.',
    author: 'Orzechu',
    username: 'Orzechu',
    page: 'https://sketchfab.com/3d-models/low-poly-old-american-brick-building-with-shop-3170993b67ee4e58b27d69d5877f71bd',
    textures: [
      'textures/MainBuilding_baseColor.jpeg',
      'textures/MainBuilding_metallicRoughness.png',
      'textures/MainBuilding_normal.jpeg',
    ],
  },
  {
    id: 'rva_detached_house_01a',
    uid: '2a4536b39df14c7fb953ec38699c817a',
    title: 'RVA Detached House 01a',
    author: 'GildedAge',
    username: 'gildedage',
    page: 'https://sketchfab.com/3d-models/rva-detached-house-01a-2a4536b39df14c7fb953ec38699c817a',
    textures: [
      'textures/All_Surfaces_diffuse.png',
      'textures/All_Surfaces_normal.png',
      'textures/All_Surfaces_specularGlossiness.png',
    ],
  },
  {
    id: 'rva_detached_house_02a',
    uid: '1402df424d674ac39374f1791d56376e',
    title: 'RVA Detached House 02a',
    author: 'GildedAge',
    username: 'gildedage',
    page: 'https://sketchfab.com/3d-models/rva-detached-house-02a-1402df424d674ac39374f1791d56376e',
    textures: ['textures/All_Surfaces_diffuse.png', 'textures/All_Surfaces_specularGlossiness.png'],
  },
  {
    id: 'rva_detached_house_02b',
    uid: '2e8c66f89f45465f904f6422acc2aab1',
    title: 'RVA Detached House 02B',
    author: 'GildedAge',
    username: 'gildedage',
    page: 'https://sketchfab.com/3d-models/rva-detached-house-02b-2e8c66f89f45465f904f6422acc2aab1',
    textures: [
      'textures/All_Surfaces_diffuse.png',
      'textures/All_Surfaces_normal.png',
      'textures/All_Surfaces_specularGlossiness.png',
    ],
  },
  {
    id: 'rva_detached_house_03a',
    uid: '8de5dcfdc4b44456879604c9a6795b4d',
    title: 'RVA Detached House 03a',
    author: 'GildedAge',
    username: 'gildedage',
    page: 'https://sketchfab.com/3d-models/rva-detached-house-03a-8de5dcfdc4b44456879604c9a6795b4d',
    textures: [
      'textures/Material_diffuse.png',
      'textures/Material_normal.png',
      'textures/Material_specularGlossiness.png',
    ],
  },
  {
    id: 'rva_detached_house_03c',
    uid: '712addc7d8464ce88e958433bacdf76a',
    title: 'RVA Detached House 03c',
    author: 'GildedAge',
    username: 'gildedage',
    page: 'https://sketchfab.com/3d-models/rva-detached-house-03c-712addc7d8464ce88e958433bacdf76a',
    textures: [
      'textures/Material_diffuse.png',
      'textures/Material_normal.png',
      'textures/Material_specularGlossiness.png',
    ],
  },
  {
    id: 'rva_detached_house_04a',
    uid: '24e0d7d6d9514e69b504d11c6b8117f3',
    title: 'RVA Detached House 04a',
    author: 'GildedAge',
    username: 'gildedage',
    page: 'https://sketchfab.com/3d-models/rva-detached-house-04a-24e0d7d6d9514e69b504d11c6b8117f3',
    textures: [
      'textures/Material.001_diffuse.png',
      'textures/Material.001_normal.png',
      'textures/Material.001_specularGlossiness.png',
    ],
  },
  {
    id: 'rva_detached_house_04b',
    uid: 'd18cb26c342146aabb3b4aadbf860369',
    title: 'RVA Detached House 04b',
    author: 'GildedAge',
    username: 'gildedage',
    page: 'https://sketchfab.com/3d-models/rva-detached-house-04b-d18cb26c342146aabb3b4aadbf860369',
    textures: [
      'textures/Material.001_diffuse.png',
      'textures/Material.001_normal.png',
      'textures/Material.001_specularGlossiness.png',
    ],
  },
  {
    id: 'rva_duplex_01a',
    uid: '70436f6bde1b43c8a8fe2e630f0fa4d0',
    title: 'RVA Duplex 01a',
    author: 'GildedAge',
    username: 'gildedage',
    page: 'https://sketchfab.com/3d-models/rva-duplex-01a-70436f6bde1b43c8a8fe2e630f0fa4d0',
    textures: [
      'textures/All_Surfaces_diffuse.png',
      'textures/All_Surfaces_normal.png',
      'textures/All_Surfaces_specularGlossiness.png',
    ],
  },
  {
    id: 'rva_duplex_01b',
    uid: 'c15aa7e064a24323b10271c05c8dc35d',
    title: 'RVA Duplex 01b',
    author: 'GildedAge',
    username: 'gildedage',
    page: 'https://sketchfab.com/3d-models/rva-duplex-01b-c15aa7e064a24323b10271c05c8dc35d',
    textures: [
      'textures/All_Surfaces_diffuse.png',
      'textures/All_Surfaces_normal.png',
      'textures/All_Surfaces_specularGlossiness.png',
    ],
  },
  {
    id: 'rva_duplex_02a',
    uid: '564e912772eb45bab4abb2c176aace8c',
    title: 'RVA Duplex 02a',
    author: 'GildedAge',
    username: 'gildedage',
    page: 'https://sketchfab.com/3d-models/rva-duplex-02a-564e912772eb45bab4abb2c176aace8c',
    textures: [
      'textures/All_Surfaces_diffuse.png',
      'textures/All_Surfaces_normal.png',
      'textures/All_Surfaces_specularGlossiness.png',
    ],
  },
  {
    id: 'rva_duplex_02b',
    uid: '9cc8cfa308da400bb3e6c8a304ffb4ae',
    title: 'RVA Duplex 02b',
    author: 'GildedAge',
    username: 'gildedage',
    page: 'https://sketchfab.com/3d-models/rva-duplex-02b-9cc8cfa308da400bb3e6c8a304ffb4ae',
    textures: [
      'textures/All_Surfaces_diffuse.png',
      'textures/All_Surfaces_normal.png',
      'textures/All_Surfaces_specularGlossiness.png',
    ],
  },
  {
    id: 'rva_house_01_brick_alternate',
    uid: '1a0383de1d9f426e95a7b9fe01881621',
    title: 'RVA House 01 Brick Alternate',
    author: 'GildedAge',
    username: 'gildedage',
    page: 'https://sketchfab.com/3d-models/rva-house-01-brick-alternate-1a0383de1d9f426e95a7b9fe01881621',
    textures: [
      'textures/All_Surfaces_diffuse.png',
      'textures/All_Surfaces_normal.png',
      'textures/All_Surfaces_specularGlossiness.png',
    ],
  },
];

/** Where a Sketchfab model's public record is read, with no credentials — #1585. */
export function sketchfabRecordUrl(uid: string): string {
  return `https://api.sketchfab.com/v3/models/${uid}`;
}

/** The licence a Sketchfab model's record must name: Creative Commons Attribution 4.0. */
export const SKETCHFAB_CC_BY_4 = 'creativecommons.org/licenses/by/4.0/';

/** One house model, as a source: its own record, and the owner's archive of it. */
function houseModel(model: (typeof HOUSE_MODEL_SOURCES)[number]): AssetSource {
  return {
    id: model.id,
    licencePage: sketchfabRecordUrl(model.uid),
    licencePhrase: SKETCHFAB_CC_BY_4,
    licence: 'CC-BY-4.0',
    author: model.author,
    origin: {
      from: 'placed',
      host: 'Sketchfab',
      issue: 1585,
      archive: `${model.uid}.zip`,
      page: model.page,
      members: [
        { path: 'scene.gltf' },
        { path: 'scene.bin' },
        ...model.textures.map((path) => ({ path })),
        // Sketchfab's own credit file, which names the licence and the author.
        { path: 'license.txt', mustContain: `CC-BY-4.0 (http://${SKETCHFAB_CC_BY_4})` },
      ],
      sketchfab: { uid: model.uid, username: model.username, title: model.title },
    },
  };
}

/**
 * Whether a Sketchfab model may be kept, given its public record —
 * `api.sketchfab.com/v3/models/{uid}`, read with no credentials — #1585.
 *
 * The record is JSON, so it is READ, not searched: a description that quotes
 * a licence's address cannot vouch for the model. Kept only where the record
 * is this model's (its `uid`), by the author named here (`user.username`),
 * under this title (`name`), and its own `license` names Creative Commons
 * Attribution 4.0 (`slug` `by` and the 4.0 deed) — and where
 * {@link statedLicence}'s checks of the text hold as well (no barred host, no
 * NC, ND or SA term anywhere in it).
 */
export function sketchfabVerdict(source: AssetSource, recordText: string): LicenceVerdict {
  if (source.origin.from !== 'placed') {
    return { kept: false, reason: `${source.id}: not a placed model` };
  }
  const expected = source.origin.sketchfab;
  if (expected === undefined) {
    return { kept: false, reason: `${source.id}: not a Sketchfab model` };
  }
  let record: unknown;
  try {
    record = JSON.parse(recordText);
  } catch {
    return { kept: false, reason: `${source.id}: ${source.licencePage} is not a model's record` };
  }
  const field = (value: unknown, key: string): unknown =>
    typeof value === 'object' && value !== null
      ? (value as Readonly<Record<string, unknown>>)[key]
      : undefined;
  const licence = field(record, 'license');
  const deed = field(licence, 'url');
  const facts: [string, boolean][] = [
    [`its uid is ${expected.uid}`, field(record, 'uid') === expected.uid],
    [
      `it is by ${expected.username}`,
      field(field(record, 'user'), 'username') === expected.username,
    ],
    [`it is titled "${expected.title}"`, field(record, 'name') === expected.title],
    [
      `its licence is ${SKETCHFAB_CC_BY_4}`,
      field(licence, 'slug') === 'by' &&
        typeof deed === 'string' &&
        deed.replace(/^https?:\/\//, '') === SKETCHFAB_CC_BY_4,
    ],
  ];
  const failed = facts.find(([, holds]) => !holds);
  if (failed !== undefined) {
    return {
      kept: false,
      reason: `${source.id}: ${source.licencePage} does not say ${failed[0]}`,
    };
  }
  // Re-written, because the record escapes every `/` in its strings (`http:\/\/`)
  // and the phrase is an address.
  return statedLicence(source, JSON.stringify(record));
}

/**
 * The photographic surfaces the realistic structures wear — #475, ADR 0026
 * D-12 layer 3 — each a Poly Haven CC0 texture: its id, and the file name Poly
 * Haven gives its 1K colour map (one of them spells it `diffuse`). How many
 * metres one repeat covers is `realistic-assets.ts`'s, beside the file names
 * the renderer loads.
 *
 * - `brick_wall_02` — a house and a row of shops;
 * - `clay_roof_tiles_02` — their roofs;
 * - `grey_roof_tiles_02` — a church's slate roof and spire;
 * - `old_stone_wall` — a church, its tower, and a dry-stone field wall;
 * - `dark_planks` — a barn's boards, a fence, a shopfront, a sign;
 * - `corrugated_iron` — a shed, and a barn's roof;
 * - `forest_leaves_02` — a hedge. ⚠️ Leaf litter photographed from above, the
 *   nearest thing to a clipped hedge any source in D-4 publishes; it is tinted
 *   greener in `three-renderer.ts`, and a hedge is the weakest of the nine.
 */
export const STRUCTURE_TEXTURES: readonly {
  readonly id: string;
  readonly colourFile: string;
}[] = [
  { id: 'brick_wall_02', colourFile: 'brick_wall_02_diff_1k.jpg' },
  { id: 'clay_roof_tiles_02', colourFile: 'clay_roof_tiles_02_diff_1k.jpg' },
  { id: 'grey_roof_tiles_02', colourFile: 'grey_roof_tiles_02_diff_1k.jpg' },
  { id: 'old_stone_wall', colourFile: 'old_stone_wall_diff_1k.jpg' },
  { id: 'dark_planks', colourFile: 'dark_planks_diff_1k.jpg' },
  { id: 'corrugated_iron', colourFile: 'corrugated_iron_diff_1k.jpg' },
  { id: 'forest_leaves_02', colourFile: 'forest_leaves_02_diffuse_1k.jpg' },
];

/**
 * The two surfaces the realistic ground blends into beside the grass — #627,
 * each a Poly Haven CC0 texture: its id, and its 1K colour map's file name.
 *
 * - `gravelly_sand` — the worn VERGE along the road's edge: earth and gravel
 *   where wheels and feet go and grass does not.
 * - `rocks_ground_05` — bare ROCK where the landform is steep, and SCREE above
 *   the tree line: stones on earth, which serves both, so the ground needs two
 *   new surfaces and not three (#627's "at most two").
 *
 * Downsized to {@link STRUCTURE_TEXTURE_PIXELS} by the same script as the
 * structures' maps, and encoded as KTX2: at 512 px the two pairs are about
 * 0.9 MB of build and 0.7 MiB estimated on the device, where the 1K pairs the
 * road and the grass wear would be about 3 MB of build — #627's ceiling.
 */
export const GROUND_BLEND_TEXTURES: readonly {
  readonly id: string;
  readonly colourFile: string;
}[] = [
  { id: 'gravelly_sand', colourFile: 'gravelly_sand_diff_1k.jpg' },
  { id: 'rocks_ground_05', colourFile: 'rocks_ground_05_diff_1k.jpg' },
];

/**
 * The ground surfaces taken from ambientCG — #1274, each one of its CC0
 * materials at 1K: its id, which is also the name its files carry.
 *
 * - `Rock026` — bare ROCK where the landform is steep: a fractured rock face,
 *   made by surface photogrammetry and published on 2019-10-24 (its own page,
 *   read 2026-10-12). Until #1274 a steep bank wore `rocks_ground_05`, which is
 *   loose stones on earth — scree, which a bank past the angle of repose is
 *   exactly not. That photograph keeps the scree above the tree line; this
 *   one takes the banks.
 *
 * ## ⚠️ Measured before it stayed, and the first one tried did not
 *
 * #1274 asks that each asset be measured before it stays. `Rock045`, a
 * weathered face with lichen on it, was fetched, locked, made and drawn first,
 * and read back **flatter than the grass beside it** in the browser gate's own
 * frame (`game-harness.ts` §`groundBlendProbe`, #627's measure): a contrast of
 * 0.0021 on the bank against 0.0017 to 0.0058 for level grass, where the
 * photograph it replaced read 0.0944 — so #627's own gate went red, rightly.
 * The ground's shader keeps a photograph's STRUCTURE and gives it the world's
 * colour, and a rider sees a bank from tens of metres away, where one pixel
 * covers 5 to 20 cm: a scan whose detail is all finer than that is a flat
 * slope. `Rock026`'s is fractured rock a metre across, and reads 0.0408 in the
 * same frame. A candidate for this table is screened the same way: its detail
 * has to survive a 20 cm footprint.
 *
 * Downsized to {@link STRUCTURE_TEXTURE_PIXELS} and encoded as KTX2 by the
 * same script and recipe as {@link GROUND_BLEND_TEXTURES}.
 */
export const AMBIENTCG_GROUND_TEXTURES: readonly { readonly id: string }[] = [{ id: 'Rock026' }];

/**
 * The structures' surfaces taken from ambientCG — #1535, each one of its CC0
 * materials at 1K, by the same archive, maps and recipe as
 * {@link AMBIENTCG_GROUND_TEXTURES}.
 *
 * - `PavingStones136` — a village's PAVEMENT: square concrete flags laid in a
 *   grid, made by surface photogrammetry (its own page, read 2026-10-21).
 *   Chosen over the site's cobbles and herringbones because a pavement beside
 *   a village road is laid in flags; `PavingStones128` and `126A`, the nearest
 *   in look, were passed over because their pages name "Procedural with
 *   Bitmap Elements", which {@link AMBIENTCG_TECHNIQUES_KEPT} does not keep.
 */
export const AMBIENTCG_STRUCTURE_TEXTURES: readonly { readonly id: string }[] = [
  { id: 'PavingStones136' },
];

/** The archive every {@link AMBIENTCG_GROUND_TEXTURES} entry is taken from, and the two maps taken. */
const AMBIENTCG_GROUND_ATTRIBUTE = '1K-JPG';
const AMBIENTCG_GROUND_MAPS = { colour: 'Color', normal: 'NormalGL' } as const;

/**
 * The surfaces a MAPPED town's buildings wear that the procedural kinds never
 * did — #1548, ADR 0054 — each an ambientCG CC0 material at 1K, taken through
 * #1274's origin: its own page's licence, its technique against
 * {@link AMBIENTCG_TECHNIQUES_KEPT}, its archive pinned by digest. ambientCG is
 * on ADR 0049 D-10's list already, so this is no new source.
 *
 * - `PaintedPlaster017` — `render`: white painted plaster with a hairline
 *   crack, the rendered or plastered facade of a house or a shop. Published
 *   at 1024 × 512 (`realistic-assets.ts` §`SurfaceMaps.aspect`).
 * - `Concrete048` — `concrete`: plain beige cast concrete with a vertical
 *   brushed grain, the wall of a commercial block.
 * - `Gravel035` — `flat-roof`: grey rounded gravel, the ballast a flat roof
 *   is laid under; ambientCG states the scan as 190 cm across.
 *
 * Each page, read 2026-10-21, says "All assets are released under the
 * Creative Commons CC0 license" and names "Surface Photogrammetry" as its one
 * technique.
 *
 * ## Why not a `Facade*` set, and why the windows are not in the photograph
 *
 * #1548 named ambientCG's `Facade*` sets as candidates. Read on 2026-10-21
 * through the site's own search (`ambientcg.com/api/v2/full_json?q=Facade`),
 * all 26 `Facade*` materials are made procedurally (`PBRProcedural`, which
 * the asset pages call "Prodedural"), and {@link AMBIENTCG_TECHNIQUES_KEPT}
 * refuses that. So no facade with windows in it
 * can be taken from this source today, and a mapped building's windows stay
 * geometry wearing `glass`, as a procedural building's are (#500). Every
 * candidate here was measured from a real surface.
 *
 * ## At 1K, and encoded as they came
 *
 * The owner ruled on #1548 (2026-10-21) to raise the realistic build ceiling
 * for these rather than shrink them to 512², so they are not run through
 * {@link TEXTURE_SCRIPT}: each map is ambientCG's own 1K JPEG encoded as KTX2,
 * as the road's and the grass's are (#618) — and so no Blender step either.
 * What they cost is `realistic-budget.ts` §`REALISTIC_BUILD_BYTES`.
 */
export const TOWN_STRUCTURE_TEXTURES: readonly {
  readonly id: string;
  readonly surface: (typeof TOWN_STRUCTURE_SURFACES)[number];
}[] = [
  { id: 'PaintedPlaster017', surface: 'render' },
  { id: 'Concrete048', surface: 'concrete' },
  { id: 'Gravel035', surface: 'flat-roof' },
];

/** The archive every {@link TOWN_STRUCTURE_TEXTURES} entry is taken from, and the two maps taken. */
export const TOWN_STRUCTURE_ATTRIBUTE = '1K-JPG';
export const TOWN_STRUCTURE_MAPS = { colour: 'Color', normal: 'NormalGL' } as const;

/**
 * The bark and leaves the generated trees wear — #1283, ADR 0049 D-1: each an
 * ambientCG CC0 asset at 1K, taken through #1274's origin (its own page's
 * licence, its technique against {@link AMBIENTCG_TECHNIQUES_KEPT}, its
 * archive pinned by digest) — or, since #1294, a Poly Haven one
 * ({@link POLY_HAVEN_TREE_MAPS}). Which species wears which is
 * `generated-trees.ts` §`GENERATED_SPECIES`; this is the list of what to fetch,
 * derived from it so the two cannot disagree.
 *
 * - a **bark** gives its colour and normal maps;
 * - a **leaf atlas** gives its colour map, its opacity map — the cut-out each
 *   leaf is taken by — and its normal map.
 *
 * ⚠️ **ambientCG has no needles the pipeline may take**: read on 2026-10-12,
 * its two needle atlases (`LeafSet019`, `PineNeedles001`) are both made by
 * "Approximation", which {@link AMBIENTCG_TECHNIQUES_KEPT} refuses. A reviewer
 * who remembers this note ending "so the conifers stay the Poly Haven scans"
 * is reading #1283's file: the fir's needles are Poly Haven's since #1294,
 * and the pine's since #4640.
 */
export const GENERATED_TREE_ATTRIBUTE = '1K-JPG';
export const GENERATED_BARK_MAPS = { colour: 'Color', normal: 'NormalGL' } as const;
export const GENERATED_LEAF_MAPS = {
  colour: 'Color',
  opacity: 'Opacity',
  normal: 'NormalGL',
} as const;

/**
 * The admitted sources a generated tree's bark and leaves may come from, as
 * ADR 0049 D-10 names them. D-1's body says "Bark and leaves come from
 * ambientCG", written to keep EZ-Tree's own bundled images out; its amendment
 * of 2026-10-12 records the owner's ruling that "needles and bark come from
 * Poly Haven" as well (#1294). Poly Haven was already on D-10's list for
 * photoscanned vegetation, so this is no new source. `admitted-sources.test.ts`
 * holds this list to the ADR and every worn asset's page to this list.
 */
export const GENERATED_TREE_WEARS: readonly string[] = ['ambientCG', 'Poly Haven'];

/** The size a Poly Haven map is taken at, as its API names it. */
export const POLY_HAVEN_TREE_RESOLUTION = '1k';

/**
 * The Poly Haven assets a generated tree wears, and which of each one's maps
 * are its bark and its leaf atlas, as `api.polyhaven.com/files/{id}` names
 * them — #1294. An asset named here is fetched from Poly Haven, through
 * {@link polyHavenFiles}; every other is ambientCG's.
 *
 * ## `fir_tree_01`, and why not `fir_sapling_medium`
 *
 * Both are Poly Haven CC0 models by Rob Tuytel (photography) and Rico Cilliers
 * (modeling), of the same collection, and both carry a twig atlas of the same
 * **seven photographed fir sprigs**. Read on 2026-10-12, byte for byte:
 *
 * | Map, 1K JPEG | `fir_sapling_medium` (`twigs_…`) | `fir_tree_01` (`twig_…`) |
 * |---|---|---|
 * | alpha | `1f0607dd…` | the same file |
 * | normal (`nor_gl`) | `d470dc39…` | the same file |
 * | colour (`diff`) | `db1113d3…`: black wherever the alpha is | `8c0833a1…`: the same sprigs, with green carried out from each needle's edge |
 *
 * `fir_tree_01` is taken for its colour map. A card is drawn several times
 * smaller than the atlas, so a card texel at a needle's edge averages needle
 * with background; over black that edge is a dark outline round every needle,
 * and over the needles' own green it is not. And taking it adds a source where
 * `fir_sapling_medium`'s alpha map would have changed an existing one: the
 * model's glTF does not include its alpha, so the scans' locked file list —
 * and with it the recorded input of eight committed files that do not read
 * it — would have moved.
 *
 * Its **bark** is the same asset's `bark_diff` and `bark_nor_gl`, which are
 * byte for byte `fir_sapling_medium`'s `branches_…` maps: the photographed
 * bark the scanned firs already wear.
 *
 * ## Four of the seven sprigs
 *
 * `generated-trees.ts` names each sprig by the rectangle it lies in. Measured
 * off the alpha map at half coverage on 2026-10-12: five sprigs stand upright,
 * two lean (at about 400, 300 and 510, 265 from the top left), and the
 * rectangle of the large upright one at the lower right (650 to 980 across,
 * 463 to 850 down) also holds 1 854 texels of the bare twig that crosses the
 * atlas's corner, so it is left out. The four named are the other upright
 * ones. What each one's rectangle holds beside its sprig: flecks of 1 to 22
 * texels that touch nothing, 105 texels in all, and in the third 23 texels of
 * the leaning sprig beside it — which a rectangle cannot leave out without
 * cutting the sprig it is for. The first is drawn 11 texels short on its right
 * so that its neighbour's tip is not in it, and loses 41 of its 25 109 texels.
 *
 * ## `pine_tree_01` — #4640
 *
 * The same two authors' pine, CC0, read on 2026-12-22: its `twig_…` atlas is
 * photographed pine — two leafy sprigs, and beside them cones, bare twigs and
 * loose needles, which no tree here wears. ⚠️ Its colour map is black round
 * each sprig, as `fir_sapling_medium`'s is — the dark edge the note above
 * chose `fir_tree_01` to avoid — and no other pine was looked for. Drawn as
 * the atlas has them the needles read dark and brown; `generated-trees.ts`
 * §`PINE`'s `tone` lifts their green, and what edge is left was looked at in
 * the browser and not measured.
 *
 * `generated-trees.ts` names the two sprigs by their rectangles, measured off
 * the alpha map at half coverage as connected regions: the upright one, 189
 * by 407 texels at 36, 45 from the top left (23 252 texels of sprig), and the
 * leaning one, 291 by 180 at 667, 350 (17 752), whose tip points 62° clockwise
 * of up. Its **bark** is the same asset's `bark_diff` and `bark_nor_gl`.
 */
export const POLY_HAVEN_TREE_MAPS: Readonly<
  Record<
    string,
    {
      readonly bark: { readonly colour: string; readonly normal: string };
      readonly leaf: {
        readonly colour: string;
        readonly opacity: string;
        readonly normal: string;
      };
    }
  >
> = {
  fir_tree_01: {
    bark: { colour: 'bark_diff', normal: 'bark_nor_gl' },
    leaf: { colour: 'twig_diff', opacity: 'twig_alpha', normal: 'twig_nor_gl' },
  },
  pine_tree_01: {
    bark: { colour: 'bark_diff', normal: 'bark_nor_gl' },
    leaf: { colour: 'twig_diff', opacity: 'twig_alpha', normal: 'twig_nor_gl' },
  },
};

const wornAs = (part: 'bark' | 'sprig'): readonly string[] => [
  ...new Set(GENERATED_SPECIES.map((species) => species[part].source)),
];

/**
 * Every asset a generated tree wears, once each: ambientCG's barks, then its
 * leaf atlases, then Poly Haven's — one entry an asset, with its bark's maps
 * and its atlas's where one asset is both (#1294).
 */
export const GENERATED_TREE_TEXTURES: readonly {
  readonly id: string;
  readonly from: 'ambientcg' | 'polyhaven';
  readonly maps: readonly string[];
}[] = [
  ...wornAs('bark')
    .filter((id) => !(id in POLY_HAVEN_TREE_MAPS))
    .map((id) => ({
      id,
      from: 'ambientcg' as const,
      maps: Object.values(GENERATED_BARK_MAPS),
    })),
  ...wornAs('sprig')
    .filter((id) => !(id in POLY_HAVEN_TREE_MAPS))
    .map((id) => ({
      id,
      from: 'ambientcg' as const,
      maps: Object.values(GENERATED_LEAF_MAPS),
    })),
  ...Object.entries(POLY_HAVEN_TREE_MAPS)
    .map(([id, maps]) => ({
      id,
      from: 'polyhaven' as const,
      maps: [
        ...(wornAs('bark').includes(id) ? Object.values(maps.bark) : []),
        ...(wornAs('sprig').includes(id) ? Object.values(maps.leaf) : []),
      ],
    }))
    .filter((texture) => texture.maps.length > 0),
];

/**
 * Where the maps one species wears are, relative to the downloads' directory:
 * `<id>/<id>_1K-JPG_<map>.jpg`, the names ambientCG's archive gives them
 * ({@link ambientCgArchive}), or for a Poly Haven asset `<id>/<id>_<map>_1k.jpg`,
 * the name its API gives each file ({@link polyHavenFiles}).
 */
export function generatedTreeMaps(species: GeneratedSpecies): RunPaths {
  const ambient = (id: string, map: string): string =>
    `${id}/${id}_${GENERATED_TREE_ATTRIBUTE}_${map}.jpg`;
  const haven = (id: string, map: string): string =>
    `${id}/${id}_${map}_${POLY_HAVEN_TREE_RESOLUTION}.jpg`;
  const bark = POLY_HAVEN_TREE_MAPS[species.bark.source]?.bark;
  const leaf = POLY_HAVEN_TREE_MAPS[species.sprig.source]?.leaf;
  return {
    barkColour:
      bark === undefined
        ? ambient(species.bark.source, GENERATED_BARK_MAPS.colour)
        : haven(species.bark.source, bark.colour),
    barkNormal:
      bark === undefined
        ? ambient(species.bark.source, GENERATED_BARK_MAPS.normal)
        : haven(species.bark.source, bark.normal),
    leafColour:
      leaf === undefined
        ? ambient(species.sprig.source, GENERATED_LEAF_MAPS.colour)
        : haven(species.sprig.source, leaf.colour),
    leafOpacity:
      leaf === undefined
        ? ambient(species.sprig.source, GENERATED_LEAF_MAPS.opacity)
        : haven(species.sprig.source, leaf.opacity),
    leafNormal:
      leaf === undefined
        ? ambient(species.sprig.source, GENERATED_LEAF_MAPS.normal)
        : haven(species.sprig.source, leaf.normal),
  };
}

/** The side, in pixels, the pipeline downsizes a structure's maps to. */
export const STRUCTURE_TEXTURE_PIXELS = 512;

/**
 * The two committed maps of one structure texture, as `three-renderer.ts` and
 * `realistic-assets.ts` name them.
 */
export function structureMapFiles(id: string): {
  readonly colour: string;
  readonly normal: string;
} {
  return {
    colour: `${id}_diff_${String(STRUCTURE_TEXTURE_PIXELS)}.ktx2`,
    normal: `${id}_nor_gl_${String(STRUCTURE_TEXTURE_PIXELS)}.ktx2`,
  };
}

/**
 * The JPEG `process_texture.py` writes for one of {@link structureMapFiles} —
 * #618: the Blender step is unchanged and still writes the downsized JPEG it
 * always did, into the pipeline's scratch directory, and the committed file is
 * that JPEG encoded as KTX2.
 */
export function structureMapMade(file: string): string {
  return file.replace(/\.ktx2$/, '.jpg');
}

/**
 * The roadside models' Poly Haven assets — #1274, the owner's ruling of
 * 2026-11-04 on it: a street lamp and a road barrier, each a `model` from
 * the origin #430 already reads (its licence held by {@link licenceVerdict},
 * its files by the lock), and each cut to `triangles` by
 * {@link ROADSIDE_SCRIPT} — `realistic-budget.ts` §`REALISTIC_TRIANGLES`'
 * `roadside`, which `realistic-budget.test.ts` reads the committed file
 * back against.
 *
 * - `street_lamp_01` (Josh Dean): a cast-iron lamp post with a lantern, 3.87 m.
 *   Its sibling `street_lamp_02` is a lantern on a WALL bracket, which no
 *   pavement stands.
 * - `concrete_road_barrier` (Amal Kumar): a cast concrete barrier, 1.54 m
 *   long and 0.82 m tall. `concrete_road_barrier_02`, the taller slab, was
 *   tried first: its lifting hooks are welded to its top, and the collapse
 *   left them as two spikes at any budget under 100 triangles.
 * - `trashbag` (Benny Weimer) and `old_tyre` (MP): a village's litter, by the
 *   owner's ruling of 2026-11-05 — a black bag 0.56 m tall and a worn tyre
 *   0.62 m across, cut to 60 and 64 triangles. Neither carries lettering:
 *   `can_rusted` and `cement_bag` were refused for a brand's printed on them.
 * - #4668, a street's second bench and second bin (`streets.ts`
 *   §`FurnitureLook`), neither of them collapsed (@see ROADSIDE_SCRIPT):
 *   `modular_street_seating` (Stuart Attenborrow), a timber seat and back on
 *   metal ends, 2.45 m, made of nine of its objects as `boxes`; and
 *   `metal_trash_can` (GurJas Studios), 0.91 m, made as a `lathe` from its
 *   body. Tried and left out, read off the same API on 2026-12-22:
 *   `painted_wooden_bench`, a hall settle with scrolled arms and a shelf, not
 *   a street's bench; `fire_hydrant`, whose barrel, bonnet and outlets need
 *   eight rings and a bollard's 64 triangles hold five; and
 *   `wooden_picnic_table`, which reads well at 100 triangles but is 3 m by
 *   2.2 m and stands on no pavement — a park's own placement would take it.
 */
export const ROADSIDE_MODEL_SOURCES: Readonly<
  Record<
    RoadsideModel,
    {
      readonly id: string;
      readonly triangles: number;
      /** #4668: the scan's objects that are the piece, where it is not the one named as its id is. */
      readonly objects?: readonly string[];
      /** #4668: a round piece made as a body of revolution from the scan's own profile. @see ROADSIDE_SCRIPT */
      readonly lathe?: { readonly sides: number; readonly rings: number };
      /** #4668: a piece assembled of boards and bars, each of its `objects` made the box it fills. */
      readonly boxes?: true;
    }
  >
> = {
  lamp: { id: 'street_lamp_01', triangles: 240 },
  barrier: { id: 'concrete_road_barrier', triangles: 48 },
  bag: { id: 'trashbag', triangles: 60 },
  tyre: { id: 'old_tyre', triangles: 64 },
  bench: {
    id: 'modular_street_seating',
    triangles: 108,
    objects: [
      'seat',
      'seat_back',
      'legs_double',
      'legs_single',
      'back_support_l',
      'back_support_r',
      'arm_rest_01',
      'arm_rest_02',
      'crossbar',
    ],
    boxes: true,
  },
  can: { id: 'metal_trash_can', triangles: 64, lathe: { sides: 8, rings: 4 } },
};

/**
 * The chain-link fence's Poly Haven asset — #1274, the owner's ruling of
 * 2026-11-05: `modular_chainlink_fence` (James Ray Cock; its wire's material
 * by Amal Kumar), a `model` from the origin #430 already reads, and with it
 * its `wire_opacity` map, which its glTF does not include. Its post is cut to
 * about `postTriangles` and its panel's tubes to about `panelTriangles` by
 * {@link CHAIN_LINK_SCRIPT}, five posts and four panels a piece. The
 * script's report counts 195 triangles of frame and the wire's 16; the GLB
 * the exporter writes holds 143 of frame and the 16, 159, under
 * `realistic-budget.ts` §`REALISTIC_TRIANGLES`' `chain-link`, which
 * `realistic-budget.test.ts` reads the committed file back against. Tried
 * besides, by the report's count: 12 and 24 make a piece of 172, and 24 and
 * 48 one of 324.
 */
export const CHAIN_LINK_SOURCE = {
  id: 'modular_chainlink_fence',
  opacity: 'wire_opacity',
  postTriangles: 16,
  panelTriangles: 32,
} as const;

/**
 * The cars Delivery's parked cars are drawn as in the realistic world —
 * #2847, the owner's rulings of 2026-11-18 (*"PSX Style Cars
 * (Recommended)"*) and 2026-11-19 (*"Saloon, hatchback, station wagon
 * (Recommended)"*), under ADR 0085: three bodies out of GGBotNet's CC0
 * **PSX Style Cars** pack, its `Car 02` (a 4-door saloon, 312 triangles),
 * `Car 03` (a 3-door hatchback, 448) and `Car 01` (a 5-door station wagon,
 * 438), as its page lists them. None names a maker. It replaces #2540's one
 * Kenney sedan, a toy stretched to a car's footprint.
 *
 * The pack's zip is served only through itch.io's own download flow, which a
 * script is not handed, so the owner had it downloaded through the pack's page
 * and placed under `build/raw/<id>/` (`archive`), unrenamed, as Kenney's Car
 * Kit was; its digest is in the lock. The pack carries no licence file: its
 * page states the grant, and the lock records the page's words.
 *
 * {@link VEHICLE_SCRIPT} keeps each body whole — its wheels apart, so they
 * roll and steer — brings it to `lengthMetres`, scaled evenly (the pack's own
 * proportions; its page warns that "the scale unit between cars is not
 * correct"), inside `obstacles.ts`' parked car's footprint, `widthMetres`
 * across but for its mirrors, and lays the three pictures into one atlas,
 * `atlasPixels` square, so the three are still one call. `paints` are each
 * body's pictures in the pack's paints, the first the one its model wears:
 * the texels that differ between them are its paint, which the renderer
 * paints per instance.
 */
export const DELIVERY_CAR_SOURCE = {
  id: 'ggbot-psx-style-cars',
  page: 'https://ggbot.itch.io/psx-style-cars',
  archive: 'PSX_Style_Cars_by_GGBot_(August2023).zip',
  bodies: [
    {
      name: 'saloon',
      model: 'Car 02/Car2.obj',
      paints: ['Car 02/car2.png', 'Car 02/car2_black.png', 'Car 02/car2_red.png'],
      lengthMetres: 2 * OBSTACLE_KINDS['parked-car'].halfLength,
    },
    {
      name: 'hatchback',
      model: 'Car 03/Car3.obj',
      paints: ['Car 03/car3.png', 'Car 03/car3_red.png', 'Car 03/car3_yellow.png'],
      lengthMetres: 4.2,
    },
    {
      name: 'wagon',
      model: 'Car 01/Car.obj',
      paints: [
        'Car 01/car.png',
        'Car 01/car_blue.png',
        'Car 01/car_gray.png',
        'Car 01/car_red.png',
      ],
      lengthMetres: 2 * OBSTACLE_KINDS['parked-car'].halfLength,
    },
  ],
  widthMetres: 2 * OBSTACLE_KINDS['parked-car'].halfWidth,
  atlasPixels: 256,
} as const;

/** The picture {@link VEHICLE_SCRIPT} writes beside the cars' GLB, before `encode-ktx2.ts` — #2847. */
export const DELIVERY_CAR_ATLAS_MADE = 'cars_atlas.png';

/**
 * The facade pieces a mapped footprint in a town is wrapped in — #3334, the
 * owner's direction of 2026-11-26 on it (*"build this with Quaternius's
 * Downtown City MegaKit"*), under ADR 0099 D-1: pieces out of the
 * kit's free **Standard** archive, 153 models, which its own page and the
 * archive's `License_Standard.txt` both state as CC0.
 *
 * - `licencePage` is the kit's OWN page, whose details panel reads
 *   *"License CC0"* with a link to the CC0 1.0 deed (ADR 0099 D-1: *"a kit
 *   whose own page was read on the day and states CC0"*). `realistic:fetch`
 *   reads it and refuses the kit unless it still says so.
 * - `page` is the kit's itch.io page, which the kit page links and where the
 *   archive is offered. Read on 2026-11-27 (UTC) it states *"Asset license:
 *   Creative Commons Zero v1.0 Universal"* and *"No generative AI was used"*
 *   (ADR 0049 D-2). itch.io serves a download only through its own flow,
 *   which a script is not handed, so the owner had the archive downloaded
 *   through that page and placed under `build/raw/<id>/` (`archive`),
 *   unrenamed, as the cars' was; its digest is in the lock.
 * - `licenceFile` is the archive's own statement, and the lock holds it to
 *   `licenceFilePhrase`.
 *
 * ⚠️ **The Standard archive, never the Source one**: the kit's paid Source
 * version adds engine projects and shaders, and nothing here reads it.
 *
 * {@link DOWNTOWN_KIT_SCRIPT} reads each piece's glTF out of `export`, with
 * the pictures they name (`pictures`: the importer reads every one,
 * so all are inputs, and only the colour pictures are baked).
 */
export const DOWNTOWN_KIT_SOURCE = {
  id: 'quaternius-downtown-city-megakit',
  licencePage: 'https://quaternius.com/packs/downtowncitymegakit.html',
  licencePhrase:
    'License<div class="text-right"><a href="https://creativecommons.org/publicdomain/zero/1.0/" target="_blank" >CC0</a>',
  page: 'https://quaternius.itch.io/downtown-city-megakit',
  archive: 'Downtown City MegaKit[Standard].zip',
  licenceFile: 'License_Standard.txt',
  licenceFilePhrase: 'CC0 1.0 Universal (CC0 1.0)',
  export: 'Exports/glTF (Godot)',
  pictures: [
    'T_Concrete_Asphalt_BaseColor.png',
    'T_Concrete_BaseColor.png',
    'T_dark_interior.png',
    'T_lit_interior_1.png',
    'T_lit_interior_2.png',
    'T_Concrete_Normal.png',
    'T_Concrete_ORM.png',
    'T_MetalConcrete_BaseColor.png',
    'T_MetalConcrete_Normal.png',
    'T_MetalConcrete_ORM.png',
    'T_RedBrick_BaseColor.png',
    'T_RedBrick_Normal.png',
    'T_RedBrick_ORM.png',
    'T_Trim_BaseColor.png',
    'T_Trim_Normal.png',
    'T_Trim_ORM.png',
  ],
} as const;

/**
 * The cows and sheep in the fields — #3286, and since #4387 MODELLED by
 * {@link FIELD_LIFE_SCRIPT} from the numbers committed in it: no pack, no
 * download, nothing in the lock. From #3384 (the owner's ruling of 2026-11-28)
 * until #4387 they were Quaternius's CC0 Farm Animal Pack's cow and sheep, cut
 * to 560 triangles; on 2026-12-14 the owner judged them unrealistic (cows like
 * folded paper on spike legs, far sheep like grey rocks) and asked for proper
 * models. The pack's page stays in {@link QUATERNIUS_KIT_PAGES}, as admitted
 * (ADR 0107), and nothing is taken from it.
 *
 * ⚠️ **The bale was never the pack's.** No CC0 source ADR 0099 admits
 * publishes a round bale, of those read on 2026-11-28: the Farm Animal Pack,
 * the Ultimate Animated Animal Pack, the Farm Buildings and Ultimate Crops
 * packs, the Medieval Village MegaKit and the Fantasy Props MegaKit
 * (Quaternius), and Poly Haven's models. So the script has made the bale since
 * #3384, and it is this repository's own work, as the animals now are.
 */
export const FIELD_LIFE_MODELLED_ON = '2026-12-14';

/** The script that models the road bike, and the modules it is written in — #5037. */
export const BICYCLE_SCRIPT = 'blender/process_aero_bike.py';
export const BICYCLE_MODULES: readonly string[] = [
  'fit',
  'geo',
  'solids',
  'parts',
  'levels',
  'nodes',
  'looks',
].map((module) => `blender/aero_bike/${module}.py`);
export const BICYCLE_MODELLED_ON = '2026-12-28';

/** What each of the road bike's maps is, by the name the script writes it under. */
function bicycleMapWords(made: string): string {
  const scheme: Readonly<Record<string, string>> = {
    a: 'deep green and white, gloss',
    b: 'black carbon with green, matt',
    c: 'white with green, gloss',
  };
  const letter = /_paint_([abc])_/.exec(made)?.[1];
  const what = made.includes('_paint_') ? 'the frame and fork' : 'every other part of the bicycle';
  const kind = made.includes('_normal')
    ? 'the normals'
    : made.includes('_orm')
      ? 'shade, roughness and metal, a channel each,'
      : 'the colour';
  // The gloss schemes share one roughness map, which is the first one's.
  const worn = letter === undefined ? '' : `, in the scheme ${scheme[letter] ?? ''}`;
  return `${kind} of ${what}${worn}, baked from the full-detail model by Cycles on one thread at 2048 px and halved, in the same run as the model`;
}

/** The road bike's maps, each as the script writes it and as it ships. */
function bicycleMapOutputs(): readonly EncodedAlso[] {
  return realisticBicycleMapFiles().map((file) => {
    const made = file.replace('_1024.ktx2', '.png');
    const encoding = made.includes('_normal')
      ? 'normal'
      : made.includes('_orm')
        ? 'data'
        : 'colour';
    // A glTF's picture coordinates run down from its top row, as the PNG does.
    const ktx2: Ktx2Step = { encoding, origin: 'top-left' };
    return {
      file,
      made,
      ktx2,
      modified: `${bicycleMapWords(made)}; then ${encodingWords(ktx2)}${KTX2_STEP_WORDS}${KTX2_SCRIPT_PATH}`,
    };
  });
}

/**
 * One shape as {@link FIELD_LIFE_SCRIPT} is told it: `process_field_life.py`'s
 * `<shape>`, `name|kind|pose|coat|size|level|triangles`.
 */
export function fieldLifeShapeArgument(node: FieldLifeNode): string {
  if (node.kind === 'bale') {
    return `${node.name}|bale|lying|-|${String(BALE_SIZE.diameter)}|near|${String(FIELD_LIFE_SHAPE_TRIANGLES.bale)}`;
  }
  return [
    node.name,
    node.kind,
    node.pose,
    node.coat,
    String(FIELD_LIFE_LENGTH_METRES[node.kind]),
    node.level,
    String(FIELD_LIFE_SHAPE_TRIANGLES[node.level]),
  ].join('|');
}

/**
 * The digest of a MODELLED output's input — #4387: the script itself, whose
 * numbers are the model, read from this checkout, and since #5037 the modules
 * it is written in after it, in the order the recipe names them. Its row's
 * `inputsha256`.
 */
export function modelledDigest(script: string, modules: readonly string[] = []): string {
  const digest = createHash('sha256');
  for (const each of [script, ...modules])
    digest.update(readFileSync(fileURLToPath(new URL(each, import.meta.url))));
  return digest.digest('hex');
}

/** The picture {@link DOWNTOWN_KIT_SCRIPT} writes beside the kit's GLB, before `encode-ktx2.ts` — #3334. */
export const DOWNTOWN_KIT_ATLAS_MADE = 'downtown_kit_atlas.png';

/** One piece as {@link DOWNTOWN_KIT_SCRIPT} is told it: `process_downtown_kit.py`'s `<piece>`, its options last. */
export function downtownKitPieceArgument(piece: KitPiece, cell: KitCell): string {
  const options = [
    piece.lies === true ? 'lies=1' : undefined,
    piece.mesh === undefined ? undefined : `mesh=${piece.mesh}`,
    piece.skin === undefined ? undefined : `skin=${piece.skin}`,
    piece.wall === undefined ? undefined : `wall=${piece.wall.join(',')}`,
    piece.accent === undefined ? undefined : `accent=${piece.accent.join(',')}`,
    piece.fixed === undefined ? undefined : `fixed=${piece.fixed.join(',')}`,
    piece.glass === undefined ? undefined : `glass=${piece.glass}`,
    piece.leaf === undefined ? undefined : `leaf=${piece.leaf}`,
    piece.made === undefined ? undefined : `made=${piece.made}`,
  ].filter((option) => option !== undefined);
  return [
    piece.id,
    piece.source,
    String(piece.width),
    String(piece.height),
    String(cell.x),
    String(cell.y),
    String(cell.width),
    String(cell.height),
    options.join(';'),
  ].join('|');
}

/** The kit's files the pieces are read from — #3334: each piece's own and its door leaf's, once each. */
export function downtownKitFiles(pieces: readonly KitPiece[] = KIT_PIECES): readonly string[] {
  return [
    ...new Set(
      pieces.flatMap((piece) => [piece.source, piece.leaf ?? '']).filter((name) => name !== ''),
    ),
  ];
}

/**
 * What a scenery cyclist wears — the owner's request of 2026-11-18,
 * under ADR 0026's amendment of the same date: garments, shoes and hair out
 * of MakeHuman's own CC0 system assets pack, the archive the rider's skin and
 * eyebrow already come from ({@link SYSTEM_ASSETS_ARCHIVE}), each on its own
 * `makehuman_system`, CC0 row of the pack's page, read 2026-11-18. `type` is
 * the page's type column and the archive's directory.
 *
 * ⚠️ **Nothing that prints a mark is worn as it came.** The pack's
 * `male_casualsuit02`, `male_casualsuit04`, `female_casualsuit01` and
 * `female_casualsuit02` carry MakeHuman's own wordmark across the chest and
 * are not taken; `male_casualsuit06` carries it smaller, on a plain white
 * shirt, and `blender/process_people.py` §`PAINT_OVER` paints it out before
 * anything reads the picture (ADR 0049 D-6).
 */
export const CYCLIST_GARMENTS: readonly { readonly type: string; readonly name: string }[] = [
  { type: 'clothes', name: 'male_casualsuit06' },
  { type: 'clothes', name: 'shoes02' },
  { type: 'hair', name: 'short02' },
];

/** The script that makes the scenery cyclist, and what its run is asked for. */
export const CYCLIST_SCRIPT = 'blender/process_people.py';
/** How many triangles it is cut to: **1 800**, inside `people-body.ts` §`CYCLIST_BODY_MAX_TRIANGLES`. */
export const CYCLIST_TRIANGLES = 1_800;
/** How wide its atlas is, in pixels; it is a quarter as tall. */
export const CYCLIST_ATLAS_PIXELS = 1024;
/** The picture `process_people.py` writes beside its GLB, before `encode-ktx2.ts`. */
export const CYCLIST_ATLAS_MADE = 'cyclist_atlas.png';

/** The two scripts that make the people: the first reads the library in Blender, the second packs it. */
export const ROCKETBOX_SCRIPT = 'blender/process_rocketbox.py';
export const ROCKETBOX_PACK_SCRIPT = 'rocketbox-people.ts';
/** What the first writes: the arrays the second packs, and the three pictures. */
export const ROCKETBOX_MADE = {
  arrays: 'people_arrays.json',
  heads: 'people_heads.png',
  bodies: 'people_bodies.png',
  normals: 'people_normals.png',
} as const;

/** Whom the people's files credit: MIT asks for this notice wherever they go (ADR 0121 D-4). */
export const ROCKETBOX_CREDIT = {
  creator: 'Microsoft — the Rocketbox avatar library, Copyright (c) 2020 Microsoft',
  url: 'https://github.com/microsoft/Microsoft-Rocketbox',
} as const;

/** The twelve people: where the library keeps each, and its pictures beside the head's and the body's. */
const ROCKETBOX_PEOPLE: readonly {
  readonly at: string;
  readonly prefix: string;
  readonly also?: readonly string[];
}[] = [
  { at: 'Adults/Female_Adult_04', prefix: 'f004', also: ['opacity_color'] },
  { at: 'Adults/Female_Adult_06', prefix: 'f202', also: ['opacity_color'] },
  { at: 'Adults/Female_Adult_14', prefix: 'f017', also: ['opacity_color'] },
  { at: 'Adults/Female_Adult_15', prefix: 'f018', also: ['opacity_color'] },
  { at: 'Adults/Female_Party_02', prefix: 'f022', also: ['opacity_color'] },
  { at: 'Professions/Sports_Female_02', prefix: 'f013', also: ['opacity_color'] },
  {
    at: 'Professions/Business_Female_02',
    prefix: 'f015',
    also: ['opacity_color', 'glasses_opacity_color'],
  },
  { at: 'Adults/Male_Adult_05', prefix: 'm009', also: ['opacity_color'] },
  { at: 'Adults/Male_Adult_12', prefix: 'm007' },
  { at: 'Adults/Male_Adult_18', prefix: 'm023' },
  { at: 'Professions/Sports_Male_04', prefix: 'm026' },
  { at: 'Professions/Business_Male_07', prefix: 'm018' },
];

/** The library's movements: seven walks and an idle each. */
const ROCKETBOX_CLIPS: readonly string[] = [
  'xy/f_walk_neutral',
  'xy/f_walk_neutral_01',
  'xy/f_walk_stroll_01',
  'xy/f_walk_slow_01',
  'xy/m_walk_neutral',
  'xy/m_walk_neutral_01',
  'xy/m_walk_slow_01',
  'static/f_idle_neutral_01',
  'static/m_idle_neutral_01',
];

/** Every file of the library that is read, by its own path there. */
export const ROCKETBOX_FILES: readonly string[] = [
  'LICENSE.md',
  ...ROCKETBOX_PEOPLE.flatMap(({ at, prefix, also = [] }) => [
    `Assets/Avatars/${at}/Export/${at.split('/')[1] ?? ''}.fbx`,
    ...['head_color', 'head_normal', 'body_color', 'body_normal', ...also].map(
      (picture) => `Assets/Avatars/${at}/Textures/${prefix}_${picture}.tga`,
    ),
  ]),
  ...ROCKETBOX_CLIPS.map((clip) => {
    const [kind = '', name = ''] = clip.split('/');
    return `Assets/Animations/all_animations_max_motextr_${kind}/${name}.max.fbx`;
  }),
];

/**
 * Every upstream input. Why each one, briefly — `docs/spikes/0005` has the
 * rest, and #474 the vegetation's own reasons:
 *
 * - `farm_field` — midday, partly cloudy, low contrast: the light `world.ts`'s
 *   own sun already assumes. 2K, the size the owner looked at on the tablet.
 * - `asphalt_02`, `sparse_grass` — the road and the ground, at **1K** and
 *   colour + normal only: #457's device run put 2K surfaces at 128 MiB of the
 *   355 MiB all-on estimate against 32 MiB for 1K, and the roughness map is a
 *   third of that for a term the chase camera barely sees.
 * - ⚠️ `island_tree_02`, `tree_small_02` — the two broadleaf scans #457 used
 *   are NOT here since #1293: the owner ruled on 2026-11-26 that they go, the
 *   generated broadleaves (#1283) being what every ride draws. Their recipe
 *   and their pinned inputs are this file's and `inputs.lock.json`'s history.
 * - `fir_sapling_medium` — the conifer. #457's `fir_sapling` was a 1.3 m
 *   sapling scaled to a tree and read as bare twigs (spike 0005 §"What the
 *   pictures already say"); this pack's saplings are about 9 m.
 * - `shrub_02`, `boulder_01` — the shrub and the rock, #474's two new kinds.
 * - {@link SHRUB_SCANS}, {@link ROCK_SCANS} — #4669's four more shrubs and
 *   five more rocks.
 * - `makehuman` — the rider's body: base mesh, default skeleton and weights,
 *   CC0 since September 2020, stated in the repository's own asset licence
 *   and again in the mesh file's header.
 * - `microsoft-rocketbox` — the people beside the road (#5034, ADR 0121):
 *   twelve of the library's avatars and nine of its movements, MIT.
 * - {@link STRUCTURE_TEXTURES} — the structures' surfaces (#475, ADR 0026
 *   D-12 layer 3). ⚠️ **Surfaces, not buildings**: no source in D-4's list
 *   publishes a whole country building — Poly Haven's `buildings` category,
 *   read on 2026-09-22, is thirteen urban facade kits, gates and shutters, the
 *   facades at 118 000 to 175 000 triangles — so the structures are built from
 *   numbers in `three-renderer.ts` and wear these.
 * - {@link ROADSIDE_MODEL_SOURCES} — a street lamp and a road barrier (#1274),
 *   and a village's litter.
 * - {@link CHAIN_LINK_SOURCE} — the chain-link fence (#1274).
 */
/**
 * How much of its baked occlusion a #4669 shrub keeps: **a half**, where every
 * plant before it keeps all of it (`process_tree.py` §`AO_SHARE`, which says
 * what was measured). These are compact plants whose cards the bake counts as
 * whole sheets: kept whole, the first object tried, `othonna_cerarioides_a`,
 * came to a mean of 0.17 beside `shrub_02_a`'s 0.73 and a generated tree's
 * leaves at 0.69 to 0.80. At a half the four come to 0.64 to 0.76.
 */
export const SHRUB_OCCLUSION_SHARE = 0.5;

/**
 * The opacity map #4669's shrubs are cut out by — Poly Haven's own
 * `Alpha` map of each, which its Blender, FBX and USD files include and its
 * glTF does not (`process_tree.py` §`<cut-out>`, which says what was
 * measured). Without it a leaf card is a whole sheet: black round every leaf
 * of the two bushes, and a fern whose every frond is a strap. Taken as the
 * `maps` of a model's selection are ({@link PolyHavenSelection}): a JPEG at
 * the model's resolution, beside its glTF.
 */
export const SHRUB_CUT_OUT_MAP = 'Alpha';

/** Poly Haven's name for a grass scan's second colouring, the same blades dry — #4642. */
export const GROUND_COVER_DRY_MAP = 'dry_diff';

/** The ambientCG atlas the ground cover's fallen leaves are cut from — #4642: autumn leaves, photographed. */
export const GROUND_COVER_LEAVES = 'LeafSet028';

/** The archive {@link GROUND_COVER_LEAVES} is read at: its 1K JPEG maps. */
export const GROUND_COVER_LEAVES_ATTRIBUTE = '1K-JPG';

/** The file {@link SHRUB_CUT_OUT_MAP} is fetched as, beside the scan's glTF: Poly Haven's own name for it. */
export function shrubCutOutFile(id: string): string {
  return `${id}_alpha_1k.jpg`;
}

/**
 * The four shrubs #4669 adds, each ONE object of a Poly Haven scan, chosen
 * for its habit — the issue's "round, upright, low and spreading, flowering".
 * Poly Haven is ADR 0049 D-10's row for "photoscanned vegetation and rocks",
 * and each asset's own page is read by `realistic:fetch` on the day it is
 * locked (`inputs.lock.json`).
 *
 * Each is one of its pack's SMALLER objects, fitted to a shrub's size at
 * runtime as every shape is: the largest of each pack was tried first, and
 * thinned from 57 000 and 143 000 triangles to a shrub's 5 500 it kept one
 * leaf in ten and read as bare wood. The round bush and the upright one are
 * two objects of one scan, a low dome and a column.
 *
 * `foliage` is how `process_tree.py` cuts it down: `auto` where the scan has
 * its wood and its leaf cards in materials of their own, `all` where a few
 * thousand triangles of leaf are the whole plant, and `solid` where the
 * leaves are modelled surfaces that a collapse keeps and a thinning does not
 * (`process_tree.py` says what was measured). `triangles` is at most 5 500 —
 * under the 5 988 of `shrub_02_c`, the heaviest shrub before #4669, so the
 * worst frame's eight shrubs are no heavier than they were
 * (`realistic-budget.ts` §`REALISTIC_NEAR_MESHES`).
 *
 * | Object | Habit | Scan | Shipped |
 * |---|---|--:|--:|
 * | `othonna_cerarioides_g` | round: a low dome | 3 124 | 2 780 |
 * | `othonna_cerarioides_d` | upright: a column of stems | 9 320 | 5 500 |
 * | `fern_02_b` | low and spreading: a rosette of fronds | 2 384 | 2 384 |
 * | `didelta_spinosa_small` | flowering: broad leaves and yellow flower heads | 38 888 | 5 334 |
 */
export const SHRUB_SCANS: readonly {
  readonly id: string;
  readonly object: string;
  readonly triangles: number;
  readonly foliage: 'auto' | 'all' | 'solid';
}[] = [
  { id: 'othonna_cerarioides', object: 'othonna_cerarioides_g', triangles: 5_500, foliage: 'auto' },
  { id: 'othonna_cerarioides', object: 'othonna_cerarioides_d', triangles: 5_500, foliage: 'auto' },
  { id: 'fern_02', object: 'fern_02_b', triangles: 2_384, foliage: 'all' },
  { id: 'didelta_spinosa', object: 'didelta_spinosa_small', triangles: 5_500, foliage: 'solid' },
];

/**
 * The five rocks #4669 adds, from two Poly Haven sets by one author — a
 * mossy brown set for a wood's floor and a grey, lichened one for open
 * ground: "from a small stone group to a boulder, matching the ground they
 * stand on".
 *
 * `objects` is one rock of the set, or several that `process_rock.py` sets
 * down together as ONE mesh (its `GROUP_LAYOUT`): a set's rocks share one
 * material, so a group is still one draw call. `triangles` is at most 2 400,
 * what `boulder_01` ships at, so the worst frame's twelve rocks are no
 * heavier than they were.
 *
 * | File | What | Scan | Shipped |
 * |---|---|--:|--:|
 * | `rock_moss_slab` | a mossy slab, wider than tall | 11 000 | 1 800 |
 * | `rock_moss_block` | a mossy boulder, as tall as wide | 10 589 | 1 800 |
 * | `rock_field_low` | a low grey field stone | 8 000 | 1 800 |
 * | `rock_field_block` | a grey boulder | 8 000 | 1 800 |
 * | `rock_stone_group` | five stones, a big one and four smaller | 41 647 | 2 400 |
 */
export const ROCK_SCANS: readonly {
  readonly file: string;
  readonly id: string;
  readonly objects: readonly string[];
  readonly triangles: number;
  readonly words: string;
}[] = [
  {
    file: 'rock_moss_slab',
    id: 'rock_moss_set_01',
    objects: ['rock_moss_set_01_rock01'],
    triangles: 1_800,
    words:
      'one rock of the set (rock_moss_set_01_rock01), collapse-decimated from 11 000 to about 1 800 triangles',
  },
  {
    file: 'rock_moss_block',
    id: 'rock_moss_set_01',
    objects: ['rock_moss_set_01_rock04'],
    triangles: 1_800,
    words:
      'one rock of the set (rock_moss_set_01_rock04), collapse-decimated from 10 589 to about 1 800 triangles',
  },
  {
    file: 'rock_field_low',
    id: 'rock_moss_set_02',
    objects: ['rock_moss_set_02_rock10'],
    triangles: 1_800,
    words:
      'one rock of the set (rock_moss_set_02_rock10), collapse-decimated from 8 000 to about 1 800 triangles',
  },
  {
    file: 'rock_field_block',
    id: 'rock_moss_set_02',
    objects: ['rock_moss_set_02_rock11'],
    triangles: 1_800,
    words:
      'one rock of the set (rock_moss_set_02_rock11), collapse-decimated from 8 000 to about 1 800 triangles',
  },
  {
    file: 'rock_stone_group',
    id: 'rock_moss_set_02',
    objects: [
      'rock_moss_set_02_rock07',
      'rock_moss_set_02_rock08',
      'rock_moss_set_02_rock09',
      'rock_moss_set_02_rock12',
      'rock_moss_set_02_rock13',
    ],
    triangles: 2_400,
    words:
      'five rocks of the set (rock07, rock08, rock09, rock12 and rock13) set down together as a group of stones — the first as scanned, each other smaller, turned and beside it, by the script’s committed layout — joined into one mesh and collapse-decimated from 41 647 to about 2 400 triangles',
  },
];

/**
 * The scans the ground cover's atlas is rendered from — #4642: Poly Haven's
 * photoscanned grasses, weeds and wild flowers, each with the cut-out map its
 * glTF does not carry ({@link SHRUB_CUT_OUT_MAP}), and for the first grass its
 * dry colouring as well. Poly Haven is ADR 0049 D-10's row for "photoscanned
 * vegetation and rocks".
 */
export const GROUND_COVER_SCANS: readonly {
  readonly id: string;
  readonly maps: readonly string[];
}[] = [
  { id: 'grass_medium_01', maps: [SHRUB_CUT_OUT_MAP, GROUND_COVER_DRY_MAP] },
  { id: 'grass_medium_02', maps: [SHRUB_CUT_OUT_MAP] },
  { id: 'grass_bermuda_01', maps: [SHRUB_CUT_OUT_MAP] },
  { id: 'dandelion_01', maps: [SHRUB_CUT_OUT_MAP] },
  { id: 'celandine_01', maps: [SHRUB_CUT_OUT_MAP] },
  { id: 'flower_heliophila', maps: [SHRUB_CUT_OUT_MAP] },
  // Poly Haven names this one's cut-out `opacity`.
  { id: 'periwinkle_plant', maps: ['opacity'] },
];

/** The script that renders the ground cover's atlas — #4642. */
export const GROUND_COVER_SCRIPT = 'blender/process_ground_cover.py';

/** The scan the atlas's run is handed first; every other it reads is {@link GROUND_COVER_ALSO_READS}. */
export const GROUND_COVER_FROM = 'grass_medium_01';

/**
 * Every other source the atlas's run reads — #4642: the rest of
 * {@link GROUND_COVER_SCANS}, ambientCG's leaves, and the rock set #4669
 * already locks, whose stones are the atlas's.
 */
export const GROUND_COVER_ALSO_READS: readonly string[] = [
  ...GROUND_COVER_SCANS.map((scan) => scan.id).filter((id) => id !== GROUND_COVER_FROM),
  GROUND_COVER_LEAVES,
  'rock_moss_set_02',
];

/**
 * How the atlas is encoded — #4642: ETC1S with its alpha, because every tile
 * is a cut-out; and flipped, so that the picture's bottom row of tiles is the
 * first the shader counts (`ground-cover.ts` §`COVER_TILES`).
 */
export const GROUND_COVER_KTX2: Ktx2Step = { encoding: 'colour-alpha', origin: 'bottom-left' };

/** What the atlas is, in words — its `ASSETS.toml` row's `modified`. */
export const GROUND_COVER_WORDS =
  'thirteen tiles of 256 × 128 px, the three of grass standing thick twice as wide, on one 1024 × 512 px picture, rendered by Cycles under an even white sky: objects of seven Poly Haven scans (grass_medium_01, also in its dry colouring; grass_medium_02; grass_bermuda_01; dandelion_01; celandine_01; flower_heliophila; periwinkle_plant) set down side by side by the script’s seeded layout and seen from the side, the thick grass from 20° above it and shorter towards both ends of its tile, the dry stalks from 20° above and whitened to 9 cm above their foot, the wild flowers from 40° above, one and a half times life size and their heads alone, each flower’s tile given one colour about its own mean, each cut out by its scan’s own alpha map; ambientCG’s LeafSet028 leaves as flat cards and stones of Poly Haven’s rock_moss_set_02 scaled to a few centimetres, seen from above; the grass tiles made grey about their own mean, the alpha raised by half but for the flowers’, four texels cleared at every edge of a tile and every clear texel given the colour of the covered ones nearest it';

export const SOURCES: readonly AssetSource[] = [
  polyHaven('farm_field', { type: 'hdri', resolution: '2k' }),
  polyHaven('asphalt_02', {
    type: 'texture',
    resolution: '1k',
    maps: ['Diffuse', 'nor_gl'],
  }),
  polyHaven('sparse_grass', {
    type: 'texture',
    resolution: '1k',
    maps: ['Diffuse', 'nor_gl'],
  }),
  polyHaven('fir_sapling_medium', { type: 'model', resolution: '1k' }),
  polyHaven('shrub_02', { type: 'model', resolution: '1k' }),
  polyHaven('boulder_01', { type: 'model', resolution: '1k' }),
  // #4669: four more shrubs, of three scans, and two sets of rocks.
  ...[...new Set(SHRUB_SCANS.map((scan) => scan.id))].map((id) =>
    polyHaven(id, { type: 'model', resolution: '1k', maps: [SHRUB_CUT_OUT_MAP] }),
  ),
  ...[...new Set(ROCK_SCANS.map((scan) => scan.id))].map((id) =>
    polyHaven(id, { type: 'model', resolution: '1k' }),
  ),
  // #4642: the ground cover's grasses, weeds and flowers, and its fallen leaves.
  ...GROUND_COVER_SCANS.map((scan) =>
    polyHaven(scan.id, { type: 'model', resolution: '1k', maps: scan.maps }),
  ),
  ambientCg(GROUND_COVER_LEAVES, GROUND_COVER_LEAVES_ATTRIBUTE, [
    GENERATED_LEAF_MAPS.colour,
    GENERATED_LEAF_MAPS.opacity,
  ]),
  ...STRUCTURE_TEXTURES.map((texture) =>
    polyHaven(texture.id, { type: 'texture', resolution: '1k', maps: ['Diffuse', 'nor_gl'] }),
  ),
  // #627: the ground's verge, rock and scree.
  ...GROUND_BLEND_TEXTURES.map((texture) =>
    polyHaven(texture.id, { type: 'texture', resolution: '1k', maps: ['Diffuse', 'nor_gl'] }),
  ),
  // #1274: the ground's bare rock, from ambientCG.
  // #1535: a village's pavement, by the same archive and maps.
  ...[...AMBIENTCG_GROUND_TEXTURES, ...AMBIENTCG_STRUCTURE_TEXTURES].map((texture) =>
    ambientCg(texture.id, AMBIENTCG_GROUND_ATTRIBUTE, [
      AMBIENTCG_GROUND_MAPS.colour,
      AMBIENTCG_GROUND_MAPS.normal,
    ]),
  ),
  // #1548: the mapped towns' render, concrete and flat roof, from ambientCG.
  ...TOWN_STRUCTURE_TEXTURES.map((texture) =>
    ambientCg(texture.id, TOWN_STRUCTURE_ATTRIBUTE, [
      TOWN_STRUCTURE_MAPS.colour,
      TOWN_STRUCTURE_MAPS.normal,
    ]),
  ),
  // #1283: the generated trees' bark and leaves, from ambientCG — and since
  // #1294 the fir's, from Poly Haven.
  ...GENERATED_TREE_TEXTURES.map((texture) =>
    texture.from === 'polyhaven'
      ? polyHaven(texture.id, {
          type: 'maps',
          resolution: POLY_HAVEN_TREE_RESOLUTION,
          maps: texture.maps,
        })
      : ambientCg(texture.id, GENERATED_TREE_ATTRIBUTE, texture.maps),
  ),
  {
    id: 'makehuman',
    licencePage: `${MAKEHUMAN_RAW}/LICENSE.md`,
    licencePhrase: 'These assets have been released under CC0 1.0 Universal',
    licence: 'CC0-1.0',
    author: 'The MakeHuman team',
    origin: {
      from: 'urls',
      files: [
        {
          path: 'base.obj',
          url: `${MAKEHUMAN_RAW}/makehuman/data/3dobjs/base.obj`,
          mustContain: 'This asset was explicitly released as CC0 in september 2020',
        },
        { path: 'default.mhskel', url: `${MAKEHUMAN_RAW}/makehuman/data/rigs/default.mhskel` },
        {
          path: 'default_weights.mhw',
          url: `${MAKEHUMAN_RAW}/makehuman/data/rigs/default_weights.mhw`,
        },
        { path: 'LICENSE.ASSETS.md', url: `${MAKEHUMAN_RAW}/LICENSE.ASSETS.md` },
        // #623: the build's targets, from the same commit.
        ...RIDER_BUILD_TARGETS.map((name) => ({
          path: `targets/${name}`,
          url: `${MAKEHUMAN_RAW}/makehuman/data/targets/${name.includes('/') ? name : `macrodetails/${name}`}`,
          mustContain: MAKEHUMAN_CC0_HEADER,
        })),
      ],
    },
  },
  {
    id: 'makehuman-system-assets',
    licencePage: SYSTEM_ASSETS_PAGE,
    licencePhrase: 'Makehuman system assets',
    licence: 'CC0-1.0',
    author: 'The MakeHuman team (makehuman_system)',
    origin: {
      from: 'archive',
      url: SYSTEM_ASSETS_ARCHIVE,
      members: [
        {
          path: 'skins/young_caucasian_male/young_lightskinned_male_diffuse.png',
          asset: { type: 'skins', name: 'young_caucasian_male' },
        },
        {
          path: 'skins/young_caucasian_male/young_caucasian_male.mhmat',
          asset: { type: 'skins', name: 'young_caucasian_male' },
          mustContain: MAKEHUMAN_CC0_HEADER,
        },
        {
          path: 'eyebrows/eyebrow001/eyebrow001.png',
          asset: { type: 'eyebrows', name: 'eyebrow001' },
        },
        {
          path: 'eyebrows/eyebrow001/eyebrow001.obj',
          asset: { type: 'eyebrows', name: 'eyebrow001' },
          mustContain: MAKEHUMAN_CC0_HEADER,
        },
        {
          path: 'eyebrows/eyebrow001/eyebrow001.mhclo',
          asset: { type: 'eyebrows', name: 'eyebrow001' },
          mustContain: MAKEHUMAN_CC0_HEADER,
        },
        {
          path: 'eyebrows/eyebrow001/eyebrow001.mhmat',
          asset: { type: 'eyebrows', name: 'eyebrow001' },
          mustContain: MAKEHUMAN_CC0_HEADER,
        },
        // The scenery cyclist's garments and hair, each on its own row.
        ...CYCLIST_GARMENTS.flatMap(({ type, name }) => [
          {
            path: `${type}/${name}/${name}.obj`,
            asset: { type, name },
            mustContain: MAKEHUMAN_CC0_HEADER,
          },
          {
            path: `${type}/${name}/${name}.mhclo`,
            asset: { type, name },
            mustContain: MAKEHUMAN_CC0_HEADER,
          },
          { path: `${type}/${name}/${name}_diffuse.png`, asset: { type, name } },
        ]),
      ],
    },
  },
  // #5034: the people beside the road, and how they move (ADR 0121).
  {
    id: 'microsoft-rocketbox',
    licencePage: `${ROCKETBOX_RAW}/LICENSE.md`,
    licencePhrase: 'Permission is hereby granted, free of charge, to any person obtaining a copy',
    licence: 'MIT',
    author: 'Microsoft',
    origin: {
      from: 'urls',
      files: ROCKETBOX_FILES.map((path) => ({
        path,
        url: `${ROCKETBOX_RAW}/${path}`,
        ...(path === 'LICENSE.md' ? { mustContain: 'Copyright (c) 2020 Microsoft' } : {}),
      })),
    },
  },
  // #1585: the house models, placed by the owner (HOUSE_MODEL_SOURCES).
  ...HOUSE_MODEL_SOURCES.map(houseModel),
  // #1274: the roadside models.
  ...REALISTIC_ROADSIDE_MODEL_NAMES.map((model) =>
    polyHaven(ROADSIDE_MODEL_SOURCES[model].id, { type: 'model', resolution: '1k' }),
  ),
  // #1274: the chain-link fence, and its wire's opacity map.
  polyHaven(CHAIN_LINK_SOURCE.id, {
    type: 'model',
    resolution: '1k',
    maps: [CHAIN_LINK_SOURCE.opacity],
  }),
  // #2847: the realistic world's cars, placed by the owner (ADR 0085).
  {
    id: DELIVERY_CAR_SOURCE.id,
    licencePage: DELIVERY_CAR_SOURCE.page,
    licencePhrase: 'This game assets is licensed under a CC0 1.0 Universal',
    licence: 'CC0-1.0',
    author: 'GGBotNet',
    origin: {
      from: 'placed',
      host: 'itch.io',
      issue: 2847,
      archive: DELIVERY_CAR_SOURCE.archive,
      page: DELIVERY_CAR_SOURCE.page,
      members: DELIVERY_CAR_SOURCE.bodies.flatMap((body) => [
        { path: body.model },
        ...body.paints.map((path) => ({ path })),
      ]),
    },
  },
  // #3334: the downtown kit's facade pieces, placed by the owner (ADR 0099 D-1).
  {
    id: DOWNTOWN_KIT_SOURCE.id,
    licencePage: DOWNTOWN_KIT_SOURCE.licencePage,
    licencePhrase: DOWNTOWN_KIT_SOURCE.licencePhrase,
    licence: 'CC0-1.0',
    author: 'Quaternius',
    origin: {
      from: 'placed',
      host: 'itch.io',
      issue: 3334,
      archive: DOWNTOWN_KIT_SOURCE.archive,
      page: DOWNTOWN_KIT_SOURCE.page,
      members: [
        // The archive's own statement of its licence, held to its words.
        {
          path: DOWNTOWN_KIT_SOURCE.licenceFile,
          mustContain: DOWNTOWN_KIT_SOURCE.licenceFilePhrase,
        },
        ...downtownKitFiles().flatMap((file) => [
          { path: `${DOWNTOWN_KIT_SOURCE.export}/${file}.gltf` },
          { path: `${DOWNTOWN_KIT_SOURCE.export}/${file}.bin` },
        ]),
        ...DOWNTOWN_KIT_SOURCE.pictures.map((picture) => ({
          path: `${DOWNTOWN_KIT_SOURCE.export}/${picture}`,
        })),
      ],
    },
  },
];

/** The Blender version every derived asset was made with, and the one a re-run must use. */
export const PINNED_BLENDER = 'Blender 4.4.3';

/**
 * The tree generator every generated tree was made with, and the one a re-run
 * must use — #1283, ADR 0049 D-1: **EZ-Tree 1.1.0**, MIT, by Daniel Greenheck,
 * the release ADR 0049 read (published 2026-01-15).
 *
 * ⚠️ **A tool, never a dependency of the product**, as Blender and
 * KTX-Software are (ADR 0026 D-5): it is a `devDependency` of this app at
 * exactly this version, `ez-tree.ts` is the one module that loads it and
 * refuses any other, and nothing under `src/` imports it. What it writes is
 * this repository's own work, dedicated `CC0-1.0` (ADR 0049 D-1); the MIT
 * licence is the tool's.
 *
 * ⚠️ **three.js is part of the pin.** EZ-Tree places every limb with three's
 * own vectors, Euler angles and quaternions (its `peerDependency`), so the
 * numbers it makes are those of the `three` this app pins too. The committed
 * trees were made on {@link EZ_TREE_THREE}. A bump of either moves
 * `generated-trees.ts` §`GENERATED_TREES`' digests or does not, and
 * `generated-trees.test.ts` says which before anything is committed: the app
 * may run a later three only while every digest still matches, and then
 * {@link EZ_TREE_THREE} and the rows that name it stay as they are (the
 * owner's ruling on #3559, 2026-12-09; `ez-tree.ts` §`ezTreeThreeFault`). A
 * NEW tree is made on {@link EZ_TREE_THREE}, or this constant moves and every
 * row that names it is rewritten in the same change.
 *
 * ⚠️ **#4640 moved it, from 0.185.1 to 0.187.0**: it made every tree again —
 * the six there were and fifteen more — on the three the app pins now, so
 * every row was rewritten because every file was.
 */
export const EZ_TREE_VERSION = '1.1.0';

/** The generator as a record names it: its name and {@link EZ_TREE_VERSION}. */
export const PINNED_EZ_TREE = `EZ-Tree ${EZ_TREE_VERSION}`;

/** The npm package {@link PINNED_EZ_TREE} is installed as. */
export const EZ_TREE_PACKAGE = '@dgreenheck/ez-tree';

/** The `three` release {@link PINNED_EZ_TREE} computed the committed trees with. */
export const EZ_TREE_THREE = '0.187.0';

/**
 * The KTX-Software release every KTX2 file was encoded with, and the one a
 * re-run must use — #618, ADR 0026 D-8 and its 2026-09-27 amendment.
 *
 * ⚠️ **A tool, never a dependency**, exactly as Blender is (D-5): nothing in
 * the product or in CI runs it, and its output is committed with a digest.
 * KTX-Software is **Apache-2.0** (its own `LICENSE.md`, read 2026-09-27, and
 * the licence the notarised macOS installer shows), and like Blender's GPL its
 * licence does not reach what it writes.
 *
 * ⚠️ **Pinned to one release and a different one is refused**, because a
 * different encoder makes different blocks and the committed bytes would then
 * describe a run nobody can repeat. `ktx create` at this version, with
 * `--threads 1`, was measured byte-stable across two runs on 2026-09-27 — for
 * Basis ETC1S and for UASTC with Zstandard alike — so `--check` compares the
 * KTX2 files byte for byte like every other derived file, and D-5's fallback
 * (a digest over decoded texels) is not needed.
 *
 * How it was installed on the machine that made the committed files, so it can
 * be installed again: the release's own macOS package,
 * `KTX-Software-4.4.2-Darwin-arm64.pkg`, SHA-256
 * `500bd8f9d63358c3f3a0d83b724c8574436a72c37dc0e4bad90ec1ca38032c3c`,
 * notarised and signed "Developer ID Installer: The Khronos Group, Inc.
 * (TD2656HYNK)", expanded with `pkgutil --expand-full` rather than installed,
 * and `ktx` run from there with `libktx.4.dylib` beside it in `../lib` — the
 * binary's own `@executable_path/../lib` rpath. `KTX` names the binary; the
 * default is `ktx` on the `PATH`, which is where the package installs it.
 */
export const PINNED_KTX = 'KTX-Software v4.4.2';

/** What `ktx --version` prints at {@link PINNED_KTX}, the whole line. */
export const PINNED_KTX_VERSION_LINE = 'ktx version: v4.4.2';

/**
 * How a picture is encoded as KTX2 — #618.
 *
 * - `colour` — a colour map with no alpha: **Basis Universal ETC1S**, sRGB.
 *   On the tablet three's `KTX2Loader` transcodes ETC1S to **ETC2 RGB**, half
 *   a byte a texel; the photographs are what the owner looked at already,
 *   and ETC1S is what spike 0015's Godot build drew them as, ETC2.
 * - `colour-alpha` — a colour map whose alpha is a cut-out (a leaf card, an
 *   impostor strip): ETC1S with its alpha slice, which transcodes to **ETC2
 *   RGBA**, a byte a texel.
 * - `normal` — a tangent-space normal map: **UASTC**, linear, with Zstandard,
 *   which transcodes to **ASTC 4×4** where the device has it, a byte a texel.
 *   UASTC rather than ETC1S because ETC1S's shared endpoints band a normal
 *   map's smooth gradients, which is the one map where banding is lighting.
 *   ⚠️ **Three channels, not the encoder's `--normal-mode`**: that mode stores
 *   X and Y in RGB and A and needs a shader to rebuild Z, and three's
 *   `normalMap` reads RGB. Nothing here changes a shader.
 * - `data` — a map that is neither colour nor a normal: the realistic
 *   bicycle's roughness maps (#624). Encoded exactly as a normal map is —
 *   UASTC, linear, with Zstandard — because what it holds is a number per
 *   texel that three reads raw, and ETC1S's shared endpoints band a smooth
 *   one. Its own name so that a row says what the map IS.
 */
export type TextureEncoding = 'colour' | 'colour-alpha' | 'normal' | 'data';

/**
 * Which corner of the picture a texture coordinate of (0, 0) names.
 *
 * ⚠️ **three cannot flip a compressed texture** — `flipY` is refused for one —
 * so a picture that was loaded with `TextureLoader`, whose `flipY` is `true`,
 * is encoded with its rows reversed (`bottom-left`), which puts every texel
 * at the texture coordinate it had before. A glTF's own maps are read
 * unflipped by `GLTFLoader` and are encoded as they are (`top-left`).
 */
export type TextureOrigin = 'top-left' | 'bottom-left';

/** One picture encoded as KTX2. */
export interface Ktx2Step {
  readonly encoding: TextureEncoding;
  readonly origin: TextureOrigin;
}

/**
 * The `ktx create` arguments for one encoding — the whole recipe, so that the
 * committed bytes follow from this table and the pinned tool alone.
 *
 * - `--threads 1` — measured byte-stable at it (see {@link PINNED_KTX}).
 * - `--generate-mipmap` — the full chain, made by the encoder: three cannot
 *   generate mipmaps for a compressed texture, and a texture sampled with a
 *   mipmapped filter and no chain is incomplete and draws black.
 * - `--fail-on-color-conversions` — a colour map is taken as the sRGB it is,
 *   and a normal map is ASSIGNED linear rather than converted, so a picture
 *   the encoder wanted to convert is a refusal rather than a quietly
 *   different map.
 * - ETC1S at `--clevel 4 --qlevel 255`, the encoder's best quality short of
 *   its slowest level; UASTC at `--uastc-quality 2` with `--zstd 18`.
 */
export function ktxCreateArguments(
  step: Ktx2Step,
  input: string,
  output: string,
): readonly string[] {
  const encoded =
    step.encoding === 'normal' || step.encoding === 'data'
      ? [
          '--format',
          'R8G8B8_UNORM',
          '--assign-tf',
          'linear',
          '--encode',
          'uastc',
          '--uastc-quality',
          '2',
          '--zstd',
          '18',
        ]
      : [
          '--format',
          step.encoding === 'colour-alpha' ? 'R8G8B8A8_SRGB' : 'R8G8B8_SRGB',
          '--encode',
          'basis-lz',
          '--clevel',
          '4',
          '--qlevel',
          '255',
        ];
  return [
    'create',
    ...encoded,
    '--generate-mipmap',
    '--threads',
    '1',
    '--fail-on-color-conversions',
    ...(step.origin === 'bottom-left' ? ['--convert-texcoord-origin', 'bottom-left'] : []),
    input,
    output,
  ];
}

/** What {@link ktxCreateArguments} does, in words — the `modified` a record carries. */
export function encodingWords(step: Ktx2Step): string {
  const codec =
    step.encoding === 'normal' || step.encoding === 'data'
      ? 'Basis Universal UASTC with Zstandard, linear'
      : step.encoding === 'colour-alpha'
        ? 'Basis Universal ETC1S with alpha, sRGB'
        : 'Basis Universal ETC1S, sRGB';
  const flipped =
    step.origin === 'bottom-left'
      ? ', its rows reversed so that it samples as the upright picture did'
      : '';
  return `encoded as KTX2 (${codec}, with its full mipmap chain${flipped}) by ${PINNED_KTX}`;
}

/** What encoding a GLB's embedded maps does, in words — `encode-ktx2.ts` §`embeddedImages` chooses each map's encoding. */
export const GLB_IMAGES_WORDS = `its embedded maps encoded as KTX2 (KHR_texture_basisu) by ${PINNED_KTX} — colour maps as Basis Universal ETC1S, with alpha where the map has it, and normal maps as UASTC with Zstandard, each with its full mipmap chain`;

/** Where {@link OutputRecipe} `ktx2` recipes' encoder step lives — #618. */
export const KTX2_SCRIPT = 'encode-ktx2.ts';

/** Where the pipeline's scripts are, relative to the repository — what a row's `script` begins with. */
export const PIPELINE_DIRECTORY = 'apps/web/tools/realistic/';

/** What was done to every colour picture of the people, in words. */
const ROCKETBOX_PICTURE_WORDS = `made in the same run by ${PIPELINE_DIRECTORY}${ROCKETBOX_SCRIPT}: what none of a person's faces uses filled with the nearest colour one does, then averaged down in linear light`;

/** The encoder's script as a two-step row's `modified` names it — #618's review. */
export const KTX2_SCRIPT_PATH = `${PIPELINE_DIRECTORY}${KTX2_SCRIPT}`;

/** What a two-step row's `modified` ends with, before {@link KTX2_SCRIPT_PATH}. */
export const KTX2_STEP_WORDS = '; the KTX2 step is made by ';

/** Where the product's realistic files are committed, repository-relative. */
export const OUTPUT_DIRECTORY = 'apps/web/public/realistic';

/** How one shipped file is made. */
export type OutputRecipe =
  /** Copied byte for byte: its `source` and `sha256` describe the same file. */
  | { readonly how: 'verbatim'; readonly file: string }
  /**
   * An upstream picture encoded as KTX2 by {@link KTX2_SCRIPT} — #618. The
   * road's and the ground's maps, which were committed verbatim until then.
   */
  | { readonly how: 'ktx2'; readonly file: string; readonly ktx2: Ktx2Step }
  /**
   * The game's wordmark — #966: the owner's committed artwork, keyed and
   * resampled by {@link WORDMARK_SCRIPT} and encoded by {@link KTX2_SCRIPT}.
   * Nothing is in the lock: the input is a file committed in this repository,
   * and the picture the encoder reads is its row's `inputsha256`.
   */
  | { readonly how: 'wordmark'; readonly ktx2: Ktx2Step }
  /**
   * The road signs' atlas — #3279: {@link SIGN_ATLAS_SCRIPT} draws its RGBA
   * pixels from arithmetic and {@link KTX2_SCRIPT} encodes them, as a drawn
   * map is made. No upstream input; the pixels' digest is the row's
   * `inputsha256`.
   */
  | { readonly how: 'signs'; readonly ktx2: Ktx2Step }
  /**
   * The broadleaves' distant picture with their leaves down — #4860:
   * {@link BARE_TREES_SCRIPT} draws its RGBA pixels from the generated trees'
   * own geometry and {@link KTX2_SCRIPT} encodes them. No upstream input; its
   * rows' digest is the row's `inputsha256`.
   */
  | { readonly how: 'bare-trees'; readonly ktx2: Ktx2Step }
  /**
   * A map the trees and bushes grown in code wear — #3322:
   * {@link GROWN_MAPS_SCRIPT} draws its RGBA pixels from arithmetic and
   * {@link KTX2_SCRIPT} encodes them, as the road signs' atlas is made. No
   * upstream input; the pixels' digest is the row's `inputsha256`.
   */
  | {
      readonly how: 'grown';
      readonly subject: GrownSubject;
      readonly map: GrownMapKind;
      readonly ktx2: Ktx2Step;
    }
  /**
   * A model this repository MAKES — #4387: its script builds it in Blender
   * from the numbers committed in the script itself. No upstream input and
   * nothing in the lock; the script is the input, with the modules it is
   * written in, and their digest ({@link modelledDigest}) is the row's
   * `inputsha256`.
   */
  | {
      readonly how: 'modelled';
      readonly script: string;
      /** The script's own modules, which are as much the input as it is — #5037. */
      readonly modules?: readonly string[];
      /** The arguments after the output paths — which shapes, what budget. */
      readonly args: readonly string[];
      /** The pictures the run writes beside its model — #5037's maps. */
      readonly alsoWrites?: readonly EncodedAlso[];
      /** The issue that made it, and the day it was modelled: its row's `source` and `read`. */
      readonly issue: number;
      readonly on: string;
    }
  /** Made by a Blender script: {@link inputDigest} of the source's locked files is its input. */
  | {
      readonly how: 'blender';
      readonly script: string;
      /** The arguments after the input and output paths — which object, what budget. */
      readonly args: readonly string[];
      /**
       * The name the script writes, where the shipped file is not what it
       * writes but that file encoded as KTX2 (#618) — with {@link ktx2}.
       */
      readonly made?: string;
      /** How {@link made} becomes the shipped file. */
      readonly ktx2?: Ktx2Step;
      /**
       * Whether the GLB the script writes has its embedded maps encoded as
       * KTX2 (`KHR_texture_basisu`) before it ships — #618. A GLB with no
       * maps (a tree's middle level, the rider) is shipped as Blender wrote it.
       */
      readonly images?: 'ktx2';
      /** The other files the same run writes, beside {@link OutputSpec.file}. */
      readonly alsoWrites?: readonly AlsoWritten[];
      /**
       * Other sources the run reads, beside {@link OutputSpec.from} — #623:
       * their `build/raw/` directories follow the recipe's own arguments, and
       * their files are in every output's input digest.
       */
      readonly alsoReads?: readonly string[];
      /**
       * #623: the app's mark at this many pixels, handed to the run as a PNG,
       * last — since #968 the owner's shield, `tools/brand/jersey-mark.ts`
       * §`committedJerseyMark`.
       */
      readonly mark?: number;
      /**
       * #2485: the pack's rider is posed at this many crank angles —
       * `rider-pack.ts` §`packPose`, written as JSON and handed to the run
       * after {@link mark}.
       */
      readonly pose?: number;
      /**
       * #2493: the rider's crash clip is made on the riding pose and #2475's
       * timeline — `rider-crash.ts` §`riderCrashPose`, written as JSON and
       * handed to the run after {@link pose}.
       */
      readonly crash?: true;
      /**
       * #5034: {@link made} is the people's arrays, which
       * {@link ROCKETBOX_PACK_SCRIPT} cuts and packs into the shipped file; or
       * {@link made} ships with its triangles in the order they are drawn in
       * (`arrange-triangles.ts`).
       */
      readonly packs?: 'people' | 'chunks';
    }
  /**
   * One level of a GENERATED tree — #1283, ADR 0049 D-1: `generated-trees.ts`
   * makes its geometry with the pinned {@link PINNED_EZ_TREE} from the tree's
   * committed seed and parameters, and {@link GENERATED_TREE_SCRIPT} dresses
   * it in its species' bark and leaves, bakes its occlusion and, for a full
   * level, renders its impostor. Its input is {@link generatedInputDigest}.
   */
  | {
      readonly how: 'generated';
      /** Which of `generated-trees.ts` §`GENERATED_TREES`. */
      readonly tree: string;
      readonly level: GeneratedLevel;
      /** Whether the GLB's embedded maps are encoded as KTX2 before it ships. */
      readonly images?: 'ktx2';
      /** The impostor strips a full level's run writes. */
      readonly alsoWrites?: readonly EncodedAlso[];
    };

/** The other files a recipe's run writes beside its own: a tree's strips, the rider's maps. */
export function alsoWritten(recipe: OutputRecipe): readonly AlsoWritten[] {
  return recipe.how === 'blender' || recipe.how === 'generated' || recipe.how === 'modelled'
    ? (recipe.alsoWrites ?? [])
    : [];
}

/**
 * A second file a Blender run writes — a tree's impostor strip — and, since
 * #618, what it ships as: {@link made} is the PNG the script writes, and
 * {@link file} is that PNG encoded as KTX2.
 */
export interface AlsoWritten {
  readonly file: string;
  readonly made: string;
  /**
   * How {@link made} is encoded into {@link file}. Absent, it ships as the
   * run wrote it — #2485: the pack's vertex-animation texture, which no
   * encoder may round, and which a KTX2 picture cannot hold.
   */
  readonly ktx2?: Ktx2Step;
  /** What it is, in words, where it is not a tree's impostor strip — #623. */
  readonly modified?: string;
  /**
   * #968: it carries the owner's mark — the rider's colour map, which prints
   * it, and the occlusion/roughness map, whose main-colour channel it cuts —
   * so it is CC-BY-4.0 and credits the owner, whatever its source's licence.
   */
  readonly wearsOwnersMark?: true;
}

/** A second file that IS encoded: every tree's impostor strip. */
export type EncodedAlso = AlsoWritten & { readonly ktx2: Ktx2Step };

/** One file the product ships. */
export interface OutputSpec {
  /** The file's name inside {@link OUTPUT_DIRECTORY}. */
  readonly file: string;
  /** Which {@link SOURCES} entry it comes from. */
  readonly from: string;
  readonly recipe: OutputRecipe;
  /** What was changed, in words — ADR 0023's `modified`, for a derived file. */
  readonly modified?: string;
  /**
   * Who a CC-BY-4.0 file credits and the link, where it is not its one
   * source's author and page — #1585: the atlas is every house model's. Since
   * #2540 a CC0 file may name one too: Kenney's car, credited as the
   * stylised world's Kenney models are, though CC0 asks for no credit.
   */
  readonly credit?: { readonly creator: string; readonly url: string };
}

const TREE_SCRIPT = 'blender/process_tree.py';

/** The script that dresses and exports a generated tree — #1283. */
export const GENERATED_TREE_SCRIPT = 'blender/process_generated_tree.py';

/** Where the generated trees' numbers are, repository-relative. */
export const GENERATED_TREES_PATH = `${PIPELINE_DIRECTORY}generated-trees.ts`;

/**
 * What a generated output's {@link OutputSpec.from} names: no single
 * {@link SOURCES} entry, because the tree is this repository's own work and
 * the assets it wears are named by its species.
 */
export const GENERATED_FROM = 'this repository, generated';

/**
 * The tools a generated tree is made with, in order: the generator on the
 * `three` it computes with, under the repository's own Node, then Blender.
 */
export const GENERATED_TOOL = `${PINNED_EZ_TREE} on three ${EZ_TREE_THREE} under Node.js 26 (.nvmrc), then ${PINNED_BLENDER}`;

/**
 * How an impostor strip is encoded — #618: ETC1S with its alpha, because the
 * strip is a cut-out; and flipped, because `TextureLoader` read the PNG with
 * `flipY` and the shader's `vStripUv` was written against that.
 */
const IMPOSTOR_KTX2: Ktx2Step = { encoding: 'colour-alpha', origin: 'bottom-left' };

/**
 * How an impostor's NORMAL strip is encoded — #630: as a normal map is (UASTC,
 * linear), and flipped for the colour strip's reason, so the two strips' texels
 * line up under one texture coordinate.
 */
const IMPOSTOR_NORMALS_KTX2: Ktx2Step = { encoding: 'normal', origin: 'bottom-left' };

/**
 * What a drawn map's {@link OutputSpec.from} names: no {@link SOURCES} entry,
 * because nothing was downloaded — #624.
 */
export const DRAWN_FROM = 'this repository';

/**
 * What a modelled output's {@link OutputSpec.from} names: no {@link SOURCES}
 * entry, because nothing was downloaded — #4387.
 */
export const MODELLED_FROM = 'this repository, modelled';

/** The tools a drawn map is made with: the drawing runs under the repository's own Node. */
export const DRAWN_TOOL = `Node.js 24 (.nvmrc), then ${PINNED_KTX}`;

/** Where the road signs' atlas is drawn — #3279. @see OutputRecipe */
export const SIGN_ATLAS_SCRIPT = 'draw-sign-atlas.ts';

/** The date #3279's atlas was drawn and dedicated — its row's `read`. */
export const SIGNS_DRAWN_ON = '2026-11-27';

/**
 * How the road signs' atlas is encoded — #3279: ETC1S with its alpha,
 * because each plate and numeral is a cut-out; and NOT flipped, because the
 * sign belt's shader reads the atlas's cells by row from the top, as the
 * script draws them, and a KTX2 is never flipped on load.
 */
export const SIGN_ATLAS_KTX2: Ktx2Step = { encoding: 'colour-alpha', origin: 'top-left' };

/** Where the bare broadleaves' distant picture is drawn — #4860. @see OutputRecipe */
export const BARE_TREES_SCRIPT = 'draw-bare-trees.ts';

/** The date #4860's picture was drawn and dedicated — its row's `read`. */
export const BARE_TREES_DRAWN_ON = '2026-12-24';

/** How it is encoded — #4860: with its alpha, the share of a texel that is wood, and read from the top. */
export const BARE_TREES_KTX2: Ktx2Step = { encoding: 'colour-alpha', origin: 'top-left' };

/** Where the grown species' maps are drawn — #3322. @see OutputRecipe */
export const GROWN_MAPS_SCRIPT = 'draw-grown-maps.ts';

/** The date #3322's maps were drawn and dedicated — their rows' `read`. */
export const GROWN_MAPS_DRAWN_ON = '2026-12-18';

/**
 * How each of the grown species' maps is encoded — #3322: the leaf atlas's
 * colour as ETC1S with its alpha, because every sprig is a cut-out; a bark's
 * colour as ETC1S; a normal map as UASTC. None is flipped: a grown card reads
 * its picture from the top row (`src/game/grown-maps.ts`
 * §`leafCellTransform`), and a bark tile repeats whichever way up it is.
 */
export function grownMapKtx2(subject: GrownSubject, map: GrownMapKind): Ktx2Step {
  if (map === 'normal') return { encoding: 'normal', origin: 'top-left' };
  return { encoding: subject === 'leaves' ? 'colour-alpha' : 'colour', origin: 'top-left' };
}

/** The file one of the grown species' maps ships as. */
export function grownMapFile(subject: GrownSubject, map: GrownMapKind): string {
  return subject === 'leaves' ? REALISTIC_GROWN_LEAVES[map] : REALISTIC_GROWN_BARK[subject][map];
}

/** Every map of the grown species: the leaf atlas's two, then each bark's two. */
export const GROWN_MAP_OUTPUTS: readonly {
  readonly subject: GrownSubject;
  readonly map: GrownMapKind;
}[] = (['leaves', ...GROWN_BARK_NAMES] as const).flatMap((subject) =>
  (['colour', 'normal'] as const).map((map) => ({ subject, map })),
);

/** The digest of the pixels one grown map's encoder reads — its row's `inputsha256`. */
export function grownDigest(subject: GrownSubject, map: GrownMapKind): string {
  return grownMapDigest(drawGrownMap(subject, map));
}

/** What a wordmark output's {@link OutputSpec.from} names — #966: the owner's committed artwork. */
export const WORDMARK_FROM = 'the owner';

/** The tools the wordmark is made with: the keying runs under the repository's own Node. */
export const WORDMARK_TOOL = `Node.js 24 (.nvmrc), then ${PINNED_KTX}`;

/**
 * How the wordmark is encoded — #966: ETC1S with its alpha, because the
 * lettering is a cut-out over the board; and flipped, because the stylised
 * world's PNG is read by `TextureLoader` with `flipY`, and the two worlds'
 * boards share one set of texture coordinates (`logo-board.ts`).
 */
const WORDMARK_KTX2: Ktx2Step = { encoding: 'colour-alpha', origin: 'bottom-left' };

/**
 * What the rider's two eyes cost — #2495: `blender/rider_kit.py`'s bands, a
 * fan of twelve round the pupil and three rings of twelve quads, twice. Taken
 * out of the body's share of the rider's 9 000 triangles, never added to it.
 */
export const RIDER_EYE_TRIANGLES = 168;

/**
 * What `realistic:process --check` requires of a run's REPORT, as well as of
 * its bytes — #900 item 2, by output file.
 *
 * ⚠️ **The first entries here were `island_tree_02`'s two files, and #1293
 * deleted them with the scan.** That scan repeats one triangle, and #696 made
 * the importer drop the same copy every run (`blender/gltf_import.py`). Only
 * about one run in fifty kept the other copy before that, so comparing the
 * files alone passed about 98 % of the time with #696's fix removed; the
 * report said how many repeated triangles were dropped, and a count that was
 * not the one the committed files were made with was a run that did not
 * reproduce them. No tree that is still shipped repeats a triangle, so no
 * tree is listed; the importer still drops one and still reports the count.
 */
export const EXPECTED_REPORTS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  // #4642: the ground cover's atlas, to the layout `ground-cover.ts` states,
  // and with no triangle of a scan dropped: a run that dropped one rendered
  // other plants than the committed file's.
  [REALISTIC_GROUND_COVER_ATLAS]: {
    tiles: COVER_TILES.length,
    width: COVER_TILE_PIXELS[0] * COVER_ATLAS_COLUMNS,
    height: COVER_TILE_PIXELS[1] * COVER_ATLAS_ROWS,
    repeatedTrianglesDropped: 0,
  },
  // #2485: the pack's rider, and the texture's shape: one column a vertex of
  // the GLB, the ones the crank moves, and a row a phase. A run that cut the
  // body or found the moving vertices differently is not this one.
  [REALISTIC_RIDER_PACK.lod]: { triangles: 1998, vertices: 1352, moving: 361, phases: 32 },
  // #2495: the rider's eyes, paid for out of the body's share of its 9 000.
  // #3022: and the crash clip's moments, the get-back-on's among them.
  [REALISTIC_RIDER]: { eyeTriangles: RIDER_EYE_TRIANGLES, triangles: 8996, crashMoments: 96 },
  // #2839: the female rider, held to the same eyes and the same crash clip.
  [REALISTIC_RIDER_FEMALE]: {
    eyeTriangles: RIDER_EYE_TRIANGLES,
    // #2839's second round: and her hair, paid for out of her body's share.
    hairTriangles: 212,
    triangles: 8994,
    crashMoments: 96,
  },
  // #5034: a run that left a maker's mark on somebody has to fail and not ship
  // it (ADR 0121 D-4): eighteen places, in the colour and in the relief.
  [REALISTIC_PEOPLE.people]: { marksPaintedOut: 36 },
  // The scenery cyclist (PR #2844): the vertices the fingers' curl moved.
  [REALISTIC_CYCLIST.model]: { fingerVerticesCurled: 3012 },
  // #2847: the cars. A run that split a wheel off differently, read another
  // texel as paint, or took another body, is not this one.
  // #3334: the downtown kit's pieces. A run that kept an inside face, lost a
  // piece, or dissolved a different face, is not this one.
  [REALISTIC_DOWNTOWN_KIT.model]: {
    pieces: KIT_PIECES.length,
    meshes: KIT_PIECES.filter((piece: KitPiece) => piece.mesh === undefined).length,
    triangles: KIT_PIECES.reduce((sum, piece) => sum + piece.triangles, 0),
    sourceTriangles: 9567,
    repeatedTrianglesDropped: 0,
  },
  // #3286: the field life's shapes. A run that lost a shape, or modelled one
  // differently (#4387), is not this one.
  [REALISTIC_FIELD_LIFE]: { shapes: FIELD_LIFE_NODES.length, triangles: 6672 },
  // #5037: the road bike's three levels, and its chain's whole number of links.
  [REALISTIC_BICYCLE]: { near: 11_994, mid: 3644, far: 678, links: 112 },
  [REALISTIC_DELIVERY_CAR]: {
    triangles: 1222,
    sourceTriangles: 1198,
    bodies: 3,
    nodes: 21,
    wheelTriangles: 336,
    indicatorTriangles: 24,
    paintTexels: 33_135,
    atlasPixels: DELIVERY_CAR_SOURCE.atlasPixels,
    levelsOfDetail: 1,
  },
};

/** Why a run's report is not what {@link EXPECTED_REPORTS} requires of `file`, or nothing. */
export function reportFaults(file: string, report: unknown): readonly string[] {
  const expected = EXPECTED_REPORTS[file];
  if (expected === undefined) return [];
  const fields = typeof report === 'object' && report !== null ? report : {};
  return Object.entries(expected).flatMap(([field, value]) => {
    const said = (fields as Readonly<Record<string, unknown>>)[field];
    return said === value
      ? []
      : [
          `${file}: its report says ${field} ${JSON.stringify(said) ?? 'nothing'}, not ${String(value)}`,
        ];
  });
}

/** The rider's script, and the one file its kit's numbers are in — #623. */
export const RIDER_SCRIPT = 'blender/process_rider.py';
export const RIDER_KIT = `${PIPELINE_DIRECTORY}blender/rider_kit.py`;
/** The one file the rider's crash clip's moments are in — #2493. */
export const RIDER_CRASH = `${PIPELINE_DIRECTORY}blender/rider_crash.py`;
/** What the rider's crash clip is made on: the riding pose and #2475's timeline — #2493. */
export const RIDER_CRASH_POSE = `${PIPELINE_DIRECTORY}rider-crash.ts`;
/** The side of each of the rider's three maps, in texels — #623. */
export const RIDER_TEXTURE_PIXELS = 1024;
/** The side of the mark's picture `process_rider.py` samples (`brand/jersey-mark.ts`). */
export const RIDER_MARK_PIXELS = 256;
/** The PNGs the rider's run writes, which the encoder turns into {@link REALISTIC_RIDER_MAPS}. */
export const RIDER_MADE = {
  colour: 'rider_kit_colour.png',
  normal: 'rider_nor_gl.png',
  orm: 'rider_orm.png',
} as const;

/**
 * Where the pack's joints come from — #2485: `rider-pack.ts` §`packPose`
 * reads them off `bicycle.ts`, and the run poses the body onto them.
 */
export const RIDER_PACK_POSE = `${PIPELINE_DIRECTORY}rider-pack.ts`;

/** Where {@link structureMap}'s script lives — #475. */
export const TEXTURE_SCRIPT = 'blender/process_texture.py';

/** The script that makes the house models and their atlas — #1585. */
export const HOUSE_SCRIPT = 'blender/process_house_models.py';

/** How a roadside model made again takes its colour — #4668. @see ROADSIDE_SCRIPT, steps 2L and 1B */
const ROADSIDE_MADE_AGAIN_COLOUR =
  "its colour the scan's own, read through each corner's texture coordinates from its colour map averaged to 32 cells a side (a flat colour where a material has no map) as one colour a scan vertex";

/** The script that cuts a roadside model and colours it a vertex at a time — #1274. */
export const ROADSIDE_SCRIPT = 'blender/process_roadside_model.py';

/** The script that builds the chain-link fence's 8 m piece — #1274. */
export const CHAIN_LINK_SCRIPT = 'blender/process_chain_link.py';

/** The script that makes the realistic world's cars — #2540, and since #2847 the three PSX cars and their atlas. */
export const VEHICLE_SCRIPT = 'blender/process_vehicle.py';

/** The script that makes the downtown kit's facade pieces and their atlas — #3334. */
export const DOWNTOWN_KIT_SCRIPT = 'blender/process_downtown_kit.py';

/** The script that makes the field life's shapes — #3286. */
export const FIELD_LIFE_SCRIPT = 'blender/process_field_life.py';

/** The downtown kit's atlas encoding: ETC1S colour, rows as Blender wrote them. */
const DOWNTOWN_KIT_ATLAS_KTX2: Ktx2Step = { encoding: 'colour', origin: 'top-left' };

/** What the house models' atlas run writes, before the KTX2 step. */
export const HOUSE_ATLAS_MADE = 'house_models_atlas.png';

/** The house models' atlas encoding: ETC1S colour, rows as Blender wrote them. */
const HOUSE_ATLAS_KTX2: Ktx2Step = { encoding: 'colour', origin: 'top-left' };

/**
 * Every shipped file, in the order the pipeline makes them.
 *
 * ⚠️ **The budgets in the arguments are the D-6 constants' numbers, not a
 * second copy of them**: `apps/web/src/game/realistic-budget.test.ts` reads each
 * output's triangles and texture sizes back off the committed bytes and holds
 * them to `realistic-budget.ts`, so a recipe that asked for more fails there.
 */
export const OUTPUTS: readonly OutputSpec[] = [
  // ⚠️ The sky stays the upstream HDR, at half-float, on purpose — #618 left it
  // out of scope: `PMREMGenerator` prefilters it, and a compressed HDR sky is
  // its own issue (#615 §"Deliberately not filed").
  { file: 'farm_field_2k.hdr', from: 'farm_field', recipe: verbatim('farm_field_2k.hdr') },
  // #618: the road's and the ground's maps, which were the upstream JPEGs
  // committed verbatim, are those JPEGs encoded as KTX2.
  ...['asphalt_02', 'sparse_grass'].flatMap((id) =>
    ['diff', 'nor_gl'].map((map): OutputSpec => {
      const upstream = `${id}_${map}_1k.jpg`;
      const ktx2: Ktx2Step = {
        encoding: map === 'diff' ? 'colour' : 'normal',
        origin: 'bottom-left',
      };
      return {
        file: `${id}_${map}_1k.ktx2`,
        from: id,
        recipe: { how: 'ktx2', file: upstream, ktx2 },
        modified: `one map of the texture (${upstream}), ${encodingWords(ktx2)}`,
      };
    }),
  ),
  // #1293: the two scanned broadleaves stood here, at 28000, and their middle
  // levels below at 6000; the owner's ruling of 2026-11-26 deleted them.
  tree('fir_sapling_medium_a', 'fir_sapling_medium', 'fir_sapling_medium_a', '24000'),
  tree('fir_sapling_medium_b', 'fir_sapling_medium', 'fir_sapling_medium_b', '24000'),
  // #617: each tree's middle level of detail, from the same pinned input.
  middle('fir_sapling_medium_a', 'fir_sapling_medium', 'fir_sapling_medium_a', '6000'),
  middle('fir_sapling_medium_b', 'fir_sapling_medium', 'fir_sapling_medium_b', '6000'),
  // #1283: the generated trees, each a full level with its strips and a middle level.
  ...GENERATED_TREES.flatMap((tree) => [generatedFull(tree), generatedMiddle(tree)]),
  plant('shrub_02_a', 'shrub_02', 'shrub_02_a', '6000'),
  plant('shrub_02_c', 'shrub_02', 'shrub_02_c', '6000'),
  {
    file: 'boulder_01.glb',
    from: 'boulder_01',
    recipe: {
      how: 'blender',
      script: 'blender/process_rock.py',
      args: ['boulder_01', '2400'],
      images: 'ktx2',
    },
    modified:
      'collapse-decimated from 66 122 to about 2 400 triangles, its colour and normal maps downsized to 512 px and its roughness map dropped; stood on its base; ambient occlusion baked into a vertex colour against a ground plane',
  },
  // #4669: four more shrubs, and five more rocks.
  ...SHRUB_SCANS.map((scan) =>
    plant(
      scan.object,
      scan.id,
      scan.object,
      String(scan.triangles),
      scan.foliage,
      SHRUB_OCCLUSION_SHARE,
      shrubCutOutFile(scan.id),
    ),
  ),
  ...ROCK_SCANS.map((scan): OutputSpec => ({
    file: `${scan.file}.glb`,
    from: scan.id,
    recipe: {
      how: 'blender',
      script: 'blender/process_rock.py',
      args: [scan.objects.join('+'), String(scan.triangles)],
      images: 'ktx2',
    },
    modified: `${scan.words}, its colour and normal maps downsized to 512 px and its roughness map dropped; stood on its base; ambient occlusion baked into a vertex colour against a ground plane`,
  })),
  // #4642: the ground cover's atlas, rendered from the scans and the leaves.
  {
    file: REALISTIC_GROUND_COVER_ATLAS,
    from: GROUND_COVER_FROM,
    recipe: {
      how: 'blender',
      script: GROUND_COVER_SCRIPT,
      args: [
        String(COVER_ATLAS_COLUMNS),
        String(COVER_TILE_PIXELS[0]),
        String(COVER_TILE_PIXELS[1]),
        ...COVER_TILES.map(
          (tile) =>
            `${tile}=${String(COVER_TILE_METRES[tile][0])}x${String(COVER_TILE_METRES[tile][1])}x${COVER_TILES.indexOf(tile) < COVER_WIDE_TILES ? '2' : '1'}`,
        ),
      ],
      made: 'ground_cover_atlas.png',
      ktx2: GROUND_COVER_KTX2,
      alsoReads: GROUND_COVER_ALSO_READS,
    },
    modified: GROUND_COVER_WORDS,
  },
  ...[...STRUCTURE_TEXTURES, ...GROUND_BLEND_TEXTURES].flatMap((texture) => {
    const made = structureMapFiles(texture.id);
    return [
      structureMap(made.colour, texture.id, texture.colourFile, 'colour'),
      structureMap(made.normal, texture.id, `${texture.id}_nor_gl_1k.jpg`, 'data'),
    ];
  }),
  // #1274: ambientCG's, by the same recipe — its files carry its own names.
  // #1535: and the pavement's, likewise.
  ...[...AMBIENTCG_GROUND_TEXTURES, ...AMBIENTCG_STRUCTURE_TEXTURES].flatMap((texture) => {
    const made = structureMapFiles(texture.id);
    const upstream = (map: string): string =>
      `${texture.id}_${AMBIENTCG_GROUND_ATTRIBUTE}_${map}.jpg`;
    return [
      structureMap(made.colour, texture.id, upstream(AMBIENTCG_GROUND_MAPS.colour), 'colour'),
      structureMap(made.normal, texture.id, upstream(AMBIENTCG_GROUND_MAPS.normal), 'data'),
    ];
  }),
  // #1548: the mapped towns' three, ambientCG's 1K maps encoded as they came.
  ...TOWN_STRUCTURE_TEXTURES.flatMap((texture) => {
    const maps = REALISTIC_STRUCTURE_SURFACES[texture.surface];
    return [
      townMap(maps.colour, texture.id, TOWN_STRUCTURE_MAPS.colour, 'colour'),
      townMap(maps.normal, texture.id, TOWN_STRUCTURE_MAPS.normal, 'normal'),
    ];
  }),
  {
    file: REALISTIC_RIDER,
    from: 'makehuman',
    recipe: {
      how: 'blender',
      script: RIDER_SCRIPT,
      args: [
        // #2504: the 8 998 a rider the frame's tables count (`realistic-budget.ts`),
        // inside the 9 000 budget. The decimator lands on the figure it is
        // asked for or a little under, and asked for 9 000 it now lands on it.
        '8998',
        String(RIDER_TEXTURE_PIXELS),
        RIDER_MADE.colour,
        RIDER_MADE.normal,
        RIDER_MADE.orm,
      ],
      alsoReads: ['makehuman-system-assets'],
      mark: RIDER_MARK_PIXELS,
      crash: true,
      alsoWrites: [
        {
          file: REALISTIC_RIDER_MAPS.colour,
          made: RIDER_MADE.colour,
          ktx2: { encoding: 'colour', origin: 'top-left' },
          modified: `the On Your Left house kit's colour map, drawn by ${PIPELINE_DIRECTORY}${RIDER_SCRIPT} from the numbers in ${RIDER_KIT} onto the rider's own texture coordinates — jersey panels (black where the kit's main colour is, which the renderer adds from the occlusion map's blue channel), seams, a zip, cuffs, bib shorts, grippers, socks and shoes, and on the upper back the owner's shield mark (#968), box-filtered to about a texel a pixel and printed in its own colours, with no text and no other mark — and the skin: MakeHuman's CC0 system skin young_caucasian_male's detail divided by its own mean, on the rider's existing tone, flat round the eyes, with MakeHuman's CC0 eyebrow001 laid on through its own fit. The kit is this repository's own design, derived from no other product (ADR 0009); the mark is the owner's CC-BY-4.0 art, so this map is CC-BY-4.0`,
          wearsOwnersMark: true,
        },
        {
          file: REALISTIC_RIDER_MAPS.normal,
          made: RIDER_MADE.normal,
          ktx2: { encoding: 'normal', origin: 'top-left' },
          modified: `a tangent-space normal map baked by Cycles on one thread from the full-resolution body onto the decimated one's texture coordinates, with the kit's relief (seams, zip, bib straps, pockets, cuffs, chamois, shoe straps) and procedural folds at the hip, knee, elbow and shoulder added from the numbers in ${RIDER_KIT}; no cloth simulation`,
        },
        {
          file: REALISTIC_RIDER_MAPS.orm,
          made: RIDER_MADE.orm,
          ktx2: { encoding: 'data', origin: 'top-left' },
          modified: `ambient occlusion baked by Cycles on one thread from the full-resolution body with the helmet in the scene (red), each garment's and the skin's roughness (green) and how much of the renderer's main kit colour each texel is, premultiplied (blue), drawn by ${PIPELINE_DIRECTORY}${RIDER_SCRIPT} from the numbers in ${RIDER_KIT}; the blue channel is cut by the owner's shield mark (#968), so this map is CC-BY-4.0`,
          wearsOwnersMark: true,
        },
      ],
    },
    modified: `the body mesh only, in an athletic, lean build — MakeHuman’s own macro targets at its default gender, age and ethnic mix with muscle at 85 % and weight at 25 % — its skeleton reduced from 163 bones to 24 with each dropped bone’s weights merged into its nearest kept ancestor, smooth-shaded, each foot below the ankle drawn out onto its own convex hull as a cycling shoe, collapse-decimated to what a modelled helmet, glasses and eyes leave of 8 998 triangles, with texture coordinates and tangents and no colour of its own — and the fingers of each hand closed round the brake hood (#2839) by MakeHuman's own finger bones and weights, after the bakes; and the helmet (a plain shell with closed vents, and straps laid along the head) and glasses (forward-facing lenses, and arms along the temples) built round the head’s own vertices, with an eyeball in each socket (#2495) — the front of a ball at the centre and radius of MakeHuman’s own CC0 eye helper, looking along its own eye bone, drawn in a pupil, an iris and a white from the numbers in ${RIDER_KIT}, ${String(RIDER_EYE_TRIANGLES)} triangles — one mesh coloured per vertex; in its rest pose; and one animation, crash (#2493): the skeleton posed at each of the moments in ${RIDER_CRASH} — thrown, landed and down, then (#3022) getting back on: rolling and sitting up off the road, crouching, lifting the bicycle by its saddle and bar, a leg over and seated, between the riding pose at the start and the end — on the timeline of src/game/delivery/crash-look.ts and from the riding joints src/game/bicycle.ts gives (read by ${RIDER_CRASH_POSE}), as src/game/three-renderer.ts poses the rider, every bone's rotation and the root's position at each. The clip is this repository's own work, derived from no other product or motion capture, and dedicated CC0-1.0 as the kit is`,
  },
  // #2839: the female rider — the same run at `process_rider.py` §`BUILDS`'
  // female build. It draws and bakes its own three maps into the scratch
  // stage, as the run always does, and NONE of them ships (no `alsoWrites`):
  // she wears the rider's, at MakeHuman's own texture coordinates
  // (`realistic-assets.ts` §`REALISTIC_RIDER_FEMALE`).
  {
    file: REALISTIC_RIDER_FEMALE,
    from: 'makehuman',
    recipe: {
      how: 'blender',
      script: RIDER_SCRIPT,
      args: [
        'female',
        // #2839's second round: her hair is paid for out of her body's share,
        // and the whole held to the 8 996 she was first built to.
        '8996',
        String(RIDER_TEXTURE_PIXELS),
        `female_${RIDER_MADE.colour}`,
        `female_${RIDER_MADE.normal}`,
        `female_${RIDER_MADE.orm}`,
      ],
      alsoReads: ['makehuman-system-assets'],
      mark: RIDER_MARK_PIXELS,
      crash: true,
    },
    modified: `the female rider (#2839): the body mesh only, in an athletic, lean build — MakeHuman’s own macro targets at the female end of its gender slider, with its default age and ethnic mix, muscle at 70 % and weight at 30 % — and her figure: MakeHuman’s own breast targets at its breast size slider’s 65 % and firmness slider’s 60 %, by its own arithmetic, and its own shape targets for narrower shoulders, waist and neck, wider hips and a softer jaw and brow, at the shares in ${RIDER_KIT} — its skeleton reduced from 163 bones to 24 with each dropped bone’s weights merged into its nearest kept ancestor, smooth-shaded, each foot below the ankle drawn out onto its own convex hull as a cycling shoe, collapse-decimated to what a modelled helmet, glasses, eyes and hair leave of 8 996 triangles, with texture coordinates and tangents and no colour of its own — and the fingers of each hand closed round the brake hood (#2839) by MakeHuman's own finger bones and weights, after the bakes; and the helmet, glasses and an eyeball in each socket (${String(RIDER_EYE_TRIANGLES)} triangles) built round this head’s own vertices exactly as the rider’s are, and her hair — a ponytail laid down the back of the neck from under the helmet’s back rim, and a band under the rim — from the numbers in ${RIDER_KIT} — one mesh coloured per vertex; in its rest pose; and one animation, crash (#2493), posed from the moments in ${RIDER_CRASH} on the riding joints read by ${RIDER_CRASH_POSE}, as the rider’s is. It carries no map: it wears the rider’s three at MakeHuman’s own texture coordinates. The clip is this repository's own work, derived from no other product or motion capture, and dedicated CC0-1.0 as the kit is`,
  },
  // The scenery cyclist (the owner's request of 2026-11-18, the first of
  // #2844's three): one dressed body, and the atlas it wears.
  {
    file: REALISTIC_CYCLIST.model,
    from: 'makehuman',
    recipe: {
      how: 'blender',
      script: CYCLIST_SCRIPT,
      args: [String(CYCLIST_TRIANGLES), String(CYCLIST_ATLAS_PIXELS), CYCLIST_ATLAS_MADE],
      packs: 'chunks',
      alsoReads: ['makehuman-system-assets'],
      alsoWrites: [
        {
          file: REALISTIC_CYCLIST.atlas,
          made: CYCLIST_ATLAS_MADE,
          ktx2: { encoding: 'colour-alpha', origin: 'top-left' },
          modified: `the scenery cyclist's one atlas, made in the same run by ${PIPELINE_DIRECTORY}${CYCLIST_SCRIPT}: MakeHuman's CC0 system skin young_caucasian_male (the face in one tile, the neck, arms and legs in another), the garments' and shoes' own photographs (male_casualsuit06, shoes02), the hair's (short02) and eyebrow001 — each cropped to what its faces use, box-filtered down to its tile, cut to the texels its faces cover and DIVIDED by a colour of its own and halved, so it holds the weave, the features and the strands as a share of a colour the renderer supplies — a garment's, a shoe's and the hair's by its mean; the skin's two tiles each by its median, the photograph's plain skin, with what is brighter than that (the shine the photograph was lit with) raised to 0.35; the bottoms by their median luminance alone, raised to 0.4, so a pair of trousers keeps its light and shade and none of its photograph's dye; and in a garment's or a shoe's tile neither the line its photograph draws round each piece nor a painted shadow is read, the cloth beside it spread over both; the hair's and the brows' own opacity in alpha, everything else opaque; the eyes and the scalp one flat tone each. MakeHuman's own wordmark, which male_casualsuit06 prints on its chest, back and sleeve, is painted out before the picture is read, and no photograph's corner (which carries its publisher's address) is inside a tile`,
        },
      ],
    },
    modified: `the body on a scenery cyclist's bicycle: MakeHuman's base mesh in the rider's own build — MakeHuman’s own macro targets at its default age and ethnic mix, gender 50 %, muscle 85 %, weight 25 % — dressed in MakeHuman's own CC0 garments, shoes, hair and eyebrows, each fitted through its own .mhclo as MakeHuman fits a proxy (a weighted mean of three base vertices and an offset scaled by the body) and skinned by the same three vertices' weights; the base vertices each garment hides dropped; each finger curled in the rest mesh, by MakeHuman's own finger bones and weights, into a relaxed hand before those bones are dropped; the eyes the base mesh's own eye helpers; the head under the hair drawn as hair; the skeleton reduced from 163 bones to the rider's 24 with each dropped bone’s weights merged into its nearest kept ancestor; each part (head, limbs, top, bottoms, shoes, hair) collapse-decimated to its share of ${String(CYCLIST_TRIANGLES)} triangles, and its texture coordinates moved into its atlas; one skinned mesh in the rest pose, a primitive a region (skin, top, bottoms, shoes, hair), with no picture and no colour of its own. It is not posed here: src/game/three-renderer.ts seats it from src/game/bicycle.ts`,
  },
  // #5034: the people beside the road — twelve bodies, their walks and idles
  // in one file, and the three pictures they wear.
  {
    file: REALISTIC_PEOPLE.people,
    from: 'microsoft-rocketbox',
    credit: ROCKETBOX_CREDIT,
    recipe: {
      how: 'blender',
      script: ROCKETBOX_SCRIPT,
      args: [ROCKETBOX_MADE.heads, ROCKETBOX_MADE.bodies, ROCKETBOX_MADE.normals],
      made: ROCKETBOX_MADE.arrays,
      packs: 'people',
      alsoWrites: [
        {
          file: REALISTIC_PEOPLE.heads,
          made: ROCKETBOX_MADE.heads,
          ktx2: { encoding: 'colour-alpha', origin: 'top-left' },
          modified: `the twelve people's heads and four of their hair's cards, a 512 px tile each, ${ROCKETBOX_PICTURE_WORDS}; a card of hair keeps the library's own opacity in alpha, with its colour spread under all that is see-through, and one headscarf's fringe is hemmed`,
        },
        {
          file: REALISTIC_PEOPLE.bodies,
          made: ROCKETBOX_MADE.bodies,
          ktx2: { encoding: 'colour-alpha', origin: 'top-left' },
          modified: `the twelve people's bodies and the rest of their hair's cards, a 512 px tile each, ${ROCKETBOX_PICTURE_WORDS}; the makers' marks painted out first — the stitching across two pairs of back pockets, a faint print on a T-shirt, the lettering and shapes on one pair of shoes and under its soles, the flame on another, and a tattoo — with the cloth's or skin's own colour round each and its grain put back; and one pair of glasses' frames in a corner of its wearer's tile`,
        },
        {
          file: REALISTIC_PEOPLE.normals,
          made: ROCKETBOX_MADE.normals,
          ktx2: { encoding: 'normal', origin: 'top-left' },
          modified: `the twelve people's normal maps, heads then bodies, a 256 px tile each: the marks painted out of the colour painted out of these too, what no face uses filled with the nearest that one does, averaged down and made unit length again`,
        },
      ],
    },
    modified: `twelve of the library's avatars and nine of its movements (seven walks, two idles), read by ${PIPELINE_DIRECTORY}${ROCKETBOX_SCRIPT} and cut and packed by ${PIPELINE_DIRECTORY}${ROCKETBOX_PACK_SCRIPT} into this repository's own binary layout (src/game/people-file.ts). The bodies: in metres; 28 bones kept, the fingers' and the face's merged into their nearest; the resting face eased by the library's own face bones, a millimetre or two at the mouth, the brow and the lids; the eyelashes, two wisps of one woman's hair and the lining of one pair of shorts left out; three skirts weighted across both legs, with the leg inside each dropped or drawn in; each cut to three levels of detail — by meshoptimizer, and the two farther ones by ${PIPELINE_DIRECTORY}cut-figure.ts — and a hat and a scarf knitted by the same script round the heads and collars of four of them, which is this repository's own work. The movements: each bone's turn from rest, a walk's distance taken out of it, its arms brought nearer the sides and their swing shortened, an idle thinned to ten samples a second and its end blended into its beginning`,
  },
  // #2485: the pack's rider — the bake half of #681. The same body, cut to
  // about 2 000 triangles, and its vertices posed at every phase of a crank
  // revolution. Nothing draws it until #681's belt.
  {
    file: REALISTIC_RIDER_PACK.lod,
    from: 'makehuman',
    recipe: {
      how: 'blender',
      script: RIDER_SCRIPT,
      args: ['lod', String(RIDER_PACK_TRIANGLES), REALISTIC_RIDER_PACK.vat],
      pose: RIDER_PACK_PHASES,
      alsoWrites: [
        {
          file: REALISTIC_RIDER_PACK.vat,
          made: REALISTIC_RIDER_PACK.vat,
          modified: `a vertex-animation texture of the pack's rider, made in the same run: each of its vertices skinned by its own weights, with the bones aimed as src/game/three-renderer.ts aims the rider's at the joints src/game/bicycle.ts's riderJoints gives (read by ${RIDER_PACK_POSE}) at ${String(RIDER_PACK_PHASES)} crank angles over one revolution, seated on the hoods with no body lean and no motion; positions in metres in the bicycle's own frame and normals, as half floats, every vertex once and the ones the crank moves once a phase, in the layout ${RIDER_PACK_POSE} states. The pose is this repository's own work, derived from no other product, and dedicated CC0-1.0 as the kit is`,
        },
      ],
    },
    modified: `the pack's rider: the body mesh only, in the rider's athletic, lean build — MakeHuman’s own macro targets at its default gender, age and ethnic mix with muscle at 85 % and weight at 25 % — its skeleton reduced from 163 bones to 24 with each dropped bone’s weights merged into its nearest kept ancestor, smooth-shaded, each foot below the ankle drawn out onto its own convex hull as a cycling shoe, collapse-decimated to what a cheaper helmet and glasses leave of ${String(RIDER_PACK_TRIANGLES)} triangles, with texture coordinates and no colour of its own — and the fingers of each hand closed round the brake hood (#2839) by MakeHuman's own finger bones and weights; and the helmet (a plain shell of three rings, without vents or straps) and glasses (one forward-facing quad a lens) built round the head’s own vertices, coloured per vertex and skinned wholly to the head bone; two skinned meshes in the rest pose`,
  },
  // #3279: the road signs' atlas, drawn here.
  {
    file: REALISTIC_SIGN_ATLAS,
    from: DRAWN_FROM,
    recipe: { how: 'signs', ktx2: SIGN_ATLAS_KTX2 },
    modified: `${SIGN_ATLAS_WORDS}; then ${encodingWords(SIGN_ATLAS_KTX2)}${KTX2_STEP_WORDS}${KTX2_SCRIPT_PATH}`,
  },
  // #4860: the broadleaves with their leaves down, drawn here.
  {
    file: REALISTIC_BARE_TREES,
    from: DRAWN_FROM,
    recipe: { how: 'bare-trees', ktx2: BARE_TREES_KTX2 },
    modified: `${BARE_TREES_WORDS}; then ${encodingWords(BARE_TREES_KTX2)}${KTX2_STEP_WORDS}${KTX2_SCRIPT_PATH}`,
  },
  // #3322: the maps the species grown in code wear, drawn here.
  ...GROWN_MAP_OUTPUTS.map(({ subject, map }): OutputSpec => {
    const ktx2 = grownMapKtx2(subject, map);
    return {
      file: grownMapFile(subject, map),
      from: DRAWN_FROM,
      recipe: { how: 'grown', subject, map, ktx2 },
      modified: `${GROWN_MAP_WORDS[subject]}${map === 'normal' ? '; this is its normal map, made from the same drawing' : ''}; then ${encodingWords(ktx2)}${KTX2_STEP_WORDS}${KTX2_SCRIPT_PATH}`,
    };
  }),
  // #966: the game's wordmark, made from the owner's committed artwork.
  {
    file: REALISTIC_WORDMARK,
    from: WORDMARK_FROM,
    recipe: { how: 'wordmark', ktx2: WORDMARK_KTX2 },
    modified: `${WORDMARK_MODIFIED_WORDS}; then ${encodingWords(WORDMARK_KTX2)}${KTX2_STEP_WORDS}${KTX2_SCRIPT_PATH}`,
  }, // #1585: the house models — a GLB of each one's geometry, and the one atlas.
  ...HOUSE_MODEL_SOURCES.map((model) => houseModelOutput(model.id)),
  houseAtlasOutput(),
  // #1274: the roadside models.
  ...REALISTIC_ROADSIDE_MODEL_NAMES.map(roadsideOutput),
  // #1274: the chain-link fence's piece, and its wire's opacity.
  {
    file: REALISTIC_CHAIN_LINK.model,
    from: CHAIN_LINK_SOURCE.id,
    recipe: {
      how: 'blender',
      script: CHAIN_LINK_SCRIPT,
      args: [String(CHAIN_LINK_SOURCE.postTriangles), String(CHAIN_LINK_SOURCE.panelTriangles)],
    },
    modified: `one 8 m piece built from the kit's double panel and its post, four panels between five posts; the post and the panel's tubes each welded and collapse-decimated, to about ${String(CHAIN_LINK_SOURCE.postTriangles)} and ${String(CHAIN_LINK_SOURCE.panelTriangles)} triangles, their base colour read through each corner's texture coordinates from the posts' colour map averaged to 32 cells a side and kept as one colour a vertex; the panels' wire planes kept with their texture coordinates, faced both ways, and coloured the wire's colour map's mean; every material and picture dropped; geometry, vertex colour and the wire's texture coordinates only`,
  },
  {
    file: REALISTIC_CHAIN_LINK.wire,
    from: CHAIN_LINK_SOURCE.id,
    recipe: {
      how: 'ktx2',
      file: `${CHAIN_LINK_SOURCE.id}_${CHAIN_LINK_SOURCE.opacity}_1k.jpg`,
      ktx2: { encoding: 'data', origin: 'top-left' },
    },
    modified: `the wire's opacity map (${CHAIN_LINK_SOURCE.id}_${CHAIN_LINK_SOURCE.opacity}_1k.jpg), ${encodingWords({ encoding: 'data', origin: 'top-left' })}`,
  },
  // #2847: the realistic world's three cars and their one atlas (ADR 0085).
  {
    file: REALISTIC_DELIVERY_CAR,
    from: DELIVERY_CAR_SOURCE.id,
    recipe: {
      how: 'blender',
      script: VEHICLE_SCRIPT,
      args: [
        DELIVERY_CAR_ATLAS_MADE,
        String(DELIVERY_CAR_SOURCE.atlasPixels),
        String(DELIVERY_CAR_SOURCE.widthMetres),
        ...DELIVERY_CAR_SOURCE.bodies.map(
          (body) =>
            `${body.name}|${body.model}|${String(body.lengthMetres)}|${body.paints.join(';')}`,
        ),
      ],
      alsoWrites: [
        {
          file: REALISTIC_DELIVERY_CAR_ATLAS,
          made: DELIVERY_CAR_ATLAS_MADE,
          ktx2: { encoding: 'colour-alpha', origin: 'top-left' },
          modified: `the cars' one atlas, made in the same run as the cars: the pack's own pictures of the saloon (Car 02), the hatchback (Car 03) and the station wagon (Car 01), 128 px each, and a white cell, two by two; in each picture the texels whose colour differs between the pack's paints of that body are its paint, stored as a grey shade (each paint's linear luminance over its own 90th percentile, averaged and kept at most 1) with alpha 1, and every other texel keeps the pack's own colour with alpha 0`,
        },
      ],
    },
    modified: `three of the pack's cars, the saloon (Car 02), the hatchback (Car 03) and the station wagon (Car 01), each read from its OBJ: kept whole, its four wheels split off as their own parts at their hubs, scaled evenly to ${DELIVERY_CAR_SOURCE.bodies.map((body) => `${String(body.lengthMetres)} m`).join(', ')} long and stood on the origin, its texture coordinates moved into its cell of the cars' atlas; an amber indicator added at each corner; every corner coloured white (the indicators amber), the pack's own normals kept, and its material and picture dropped; geometry, colour a corner and texture coordinates only, the picture in the atlas`,
    credit: { creator: 'GGBotNet', url: DELIVERY_CAR_SOURCE.page },
  },
  // #3334: the downtown kit's facade pieces and their one atlas (ADR 0099 D-1).
  {
    file: REALISTIC_DOWNTOWN_KIT.model,
    from: DOWNTOWN_KIT_SOURCE.id,
    recipe: {
      how: 'blender',
      script: DOWNTOWN_KIT_SCRIPT,
      args: [
        DOWNTOWN_KIT_ATLAS_MADE,
        String(KIT_ATLAS_PIXELS),
        String(KIT_GUTTER_PIXELS),
        ...KIT_PIECES.map((piece, index) =>
          downtownKitPieceArgument(piece, KIT_CELLS[index] as KitCell),
        ),
      ],
      alsoWrites: [
        {
          file: REALISTIC_DOWNTOWN_KIT.atlas,
          made: DOWNTOWN_KIT_ATLAS_MADE,
          ktx2: DOWNTOWN_KIT_ATLAS_KTX2,
          modified: `the facade pieces' one atlas, made in the same run as the pieces: each piece's colour baked by Cycles on one thread, as an emission, looking straight at the piece, into the piece's own cell of one ${String(KIT_ATLAS_PIXELS)} px square at ${String(KIT_PIXELS_PER_METRE)} px a metre with a margin of ${String(KIT_GUTTER_PIXELS)} px: its brick, metal and asphalt the kit's own colour pictures through the kit's own texture coordinates; its trim, its painted shop fronts and the walls of its render and stone pieces (the kit's trim and concrete pictures) baked as a neutral grey that keeps the picture's grain, for the renderer to colour a building at a time; its dark trim the trim's picture darkened; its glass one of the kit's own interior pictures laid across the piece's glass, dimmed under a flat sky colour; the awning, sign band, ladder and landing this repository's script makes in flat greys; the kit's wear masks (its vertex colours) and its normal and roughness pictures not used`,
        },
      ],
    },
    modified: `${String(KIT_PIECES.length)} facade pieces from ${String(downtownKitFiles().length)} of the kit's models (each named in inputs.lock.json; their names are too long to break on a narrow Credits screen), each read from its glTF: the faces nobody outside a building sees dropped (the kit's MI_InteriorWall, MI_FakeInterior, MI_InteriorFloor and MI_InteriorRoof), the roof piece stood upright, a door frame's opening closed with the kit's own door leaf or a pane of glass, its texture coordinates replaced by a projection straight onto the wall's plane into its cell of the pieces' atlas, a second set added that carries each face's colour class (wall, trim, accent or fixed), faces of no area dissolved and every face shaded flat, and its materials, pictures and vertex colours dropped; ${String(KIT_PIECES.filter((piece: KitPiece) => piece.mesh !== undefined).length)} of the pieces are another's mesh in a second cell of the atlas (the brick pieces walled in the kit's concrete) and have no mesh of their own; four are not the kit's: an awning, a sign band and a ladder made by this repository's script of a few boxes and quads, and a slab it lays under the kit's own railing; one mesh a piece named by its id, geometry and texture coordinates only, the picture in the atlas`,
    credit: { creator: 'Quaternius', url: DOWNTOWN_KIT_SOURCE.page },
  },
  // #5037: the road bike and the maps of its three paint schemes, modelled here.
  {
    file: REALISTIC_BICYCLE,
    from: MODELLED_FROM,
    recipe: {
      how: 'modelled',
      script: BICYCLE_SCRIPT,
      modules: BICYCLE_MODULES,
      args: [AERO_BIKE_TRIANGLES.near, AERO_BIKE_TRIANGLES.mid, AERO_BIKE_TRIANGLES.far].map(
        String,
      ),
      issue: 5037,
      on: BICYCLE_MODELLED_ON,
      alsoWrites: bicycleMapOutputs(),
    },
    modified: `an aero racing bicycle modelled from numbers: a frame and fork melted from wing-shaped tubes, one-piece bars, wheels 60 mm deep, bladed spokes, disc brakes, and a chain on real tooth counts; at most ${String(AERO_BIKE_TRIANGLES.near)} triangles near, ${String(AERO_BIKE_TRIANGLES.mid)} for another rider and ${String(AERO_BIKE_TRIANGLES.far)} for a distant one, each corner saying what it moves with. It carries no maker's shape, name or mark, no material and no picture`,
  },
  // #3286: the cows, the sheep and the bale in the fields; since #4387 all
  // three modelled here, from the script's own numbers.
  {
    file: REALISTIC_FIELD_LIFE,
    from: MODELLED_FROM,
    recipe: {
      how: 'modelled',
      script: FIELD_LIFE_SCRIPT,
      args: FIELD_LIFE_NODES.map(fieldLifeShapeArgument),
      issue: 4387,
      on: FIELD_LIFE_MODELLED_ON,
    },
    modified: `a cow and a sheep modelled from the numbers in the script, each part a loft of rings (body, neck, head, legs, ears, tail, udder), held still head up or grazing, two cow coats and a fleece, at most ${String(FIELD_LIFE_SHAPE_TRIANGLES.near)} triangles near and ${String(FIELD_LIFE_SHAPE_TRIANGLES.far)} far, one colour a corner; and a round bale. Since #4388 each animal corner's part is its colour's fourth channel, and each near, head-up animal's node carries the points and the angle its parts turn about and by`,
  },
];

/** One roadside model's GLB — #1274: its geometry, cut down, its colour in its vertices. */
function roadsideOutput(model: RoadsideModel): OutputSpec {
  const { id, triangles, objects, lathe, boxes } = ROADSIDE_MODEL_SOURCES[model];
  return {
    file: REALISTIC_ROADSIDE_MODELS[model],
    from: id,
    recipe: {
      how: 'blender',
      script: ROADSIDE_SCRIPT,
      args: [
        (objects ?? [id]).join('+'),
        String(triangles),
        ...(lathe === undefined ? [] : ['lathe', String(lathe.sides), String(lathe.rings)]),
        ...(boxes === true ? ['boxes'] : []),
      ],
    },
    modified:
      lathe !== undefined
        ? `not collapsed but measured and made again as a body of revolution of ${String(lathe.sides)} sides and ${String(lathe.rings)} rings, standing on its base: its height cut into 48 slices and each slice into 16 sectors about the middle of its footprint, a slice's radius the median over its sectors of the farthest point of the scan's surface in each, the rings the lowest slice, the highest and those the others' straight lines miss by most, and its top closed with a fan; ${ROADSIDE_MADE_AGAIN_COLOUR}, each new vertex the mean of the 8 scan vertices nearest it; its materials, maps and texture coordinates dropped; edges past 65 degrees creased and the rest shaded smooth; geometry and vertex colour only, no picture`
        : boxes === true
          ? `not collapsed but made again from ${String((objects ?? [id]).length)} of the scan's objects (${(objects ?? [id]).join(', ')}), each where the scan stands it and each the box it fills in its own frame, twelve triangles, the whole stood on its base; ${ROADSIDE_MADE_AGAIN_COLOUR}, each corner the mean of the 8 vertices of its own object nearest it; its materials, maps and texture coordinates dropped; every edge creased; geometry and vertex colour only, no picture`
          : `collapse-decimated to about ${String(triangles)} triangles and stood on its base; its base colour read through each corner's texture coordinates from its colour map averaged to 32 cells a side (a flat colour where a material has no map) and kept as one colour a vertex; its materials, maps and texture coordinates dropped; edges past 40 degrees creased and the rest shaded smooth; geometry and vertex colour only, no picture`,
  };
}

/** Every house model's source but `id`'s: each run reads them all, for the one packing. */
function otherHouses(id: string): readonly string[] {
  return HOUSE_MODEL_SOURCES.map((model) => model.id).filter((other) => other !== id);
}

/** One house model's GLB — #1585: its geometry, mapped into the shared atlas. */
function houseModelOutput(id: string): OutputSpec {
  return {
    file: houseModelFile(id as HouseModelId),
    from: id,
    recipe: { how: 'blender', script: HOUSE_SCRIPT, args: [id], alsoReads: otherHouses(id) },
    modified:
      'its parts joined and brought to metres, turned so that its long axis is X and stood on the origin, faces of no area dissolved and every face shaded flat, its materials and its own texture coordinates dropped for one new set into the atlas every house model shares (Smart UV Project over all thirteen at once); geometry only, no picture',
  };
}

/** The atlas every house model is mapped into — #1585. */
function houseAtlasOutput(): OutputSpec {
  const [first] = HOUSE_MODEL_SOURCES;
  if (first === undefined) throw new Error('no house model');
  return {
    file: REALISTIC_HOUSE_ATLAS,
    from: first.id,
    recipe: {
      how: 'blender',
      script: HOUSE_SCRIPT,
      args: ['atlas'],
      alsoReads: otherHouses(first.id),
      made: HOUSE_ATLAS_MADE,
      ktx2: HOUSE_ATLAS_KTX2,
    },
    credit: {
      creator: [...new Set(HOUSE_MODEL_SOURCES.map((model) => model.author))].join(' and '),
      url: 'https://sketchfab.com/gildedage',
    },
    modified: `each house model's colour picture baked by Cycles on one thread, as an emission through its own texture coordinates, into one 4096 px square every model is mapped into; the shop's photograph of a shop interior behind its window, and the “OPEN” sign on its door, painted over first with a dark glass (#1585, ADR 0049's amendment of 2026-10-23); then ${encodingWords(HOUSE_ATLAS_KTX2)}`,
  };
}

/**
 * One structure map: a Poly Haven 1K map downsized — #475 — and since #618
 * encoded as KTX2. The Blender step writes the JPEG it always wrote
 * ({@link structureMapMade}), into the pipeline's scratch directory.
 */
function structureMap(
  file: string,
  from: string,
  mapFile: string,
  kind: 'colour' | 'data',
): OutputSpec {
  const ktx2: Ktx2Step = {
    encoding: kind === 'colour' ? 'colour' : 'normal',
    origin: 'bottom-left',
  };
  return {
    file,
    from,
    recipe: {
      how: 'blender',
      script: TEXTURE_SCRIPT,
      args: [mapFile, String(STRUCTURE_TEXTURE_PIXELS), kind],
      made: structureMapMade(file),
      ktx2,
    },
    modified: `one map of the texture (${mapFile}), downsized from 1024 to ${String(STRUCTURE_TEXTURE_PIXELS)} px and re-encoded as JPEG; then ${encodingWords(ktx2)}`,
  };
}

/**
 * One map of a {@link TOWN_STRUCTURE_TEXTURES} entry — #1548: ambientCG's 1K
 * JPEG out of its archive, encoded as KTX2 with no step between, the road's
 * recipe. `bottom-left`, as every map `TextureLoader` used to flip is.
 */
function townMap(
  file: string,
  from: string,
  map: string,
  encoding: 'colour' | 'normal',
): OutputSpec {
  const upstream = `${from}_${TOWN_STRUCTURE_ATTRIBUTE}_${map}.jpg`;
  const ktx2: Ktx2Step = { encoding, origin: 'bottom-left' };
  return {
    file,
    from,
    recipe: { how: 'ktx2', file: upstream, ktx2 },
    modified: `one map of the material (${upstream}), ${encodingWords(ktx2)}`,
  };
}

function verbatim(file: string): OutputRecipe {
  return { how: 'verbatim', file };
}

/** A tree: the near mesh, and the impostor strip rendered from the full scan. */
function tree(name: string, from: string, object: string, triangles: string): OutputSpec {
  return {
    file: `${name}.glb`,
    from,
    recipe: {
      how: 'blender',
      script: TREE_SCRIPT,
      args: [object, triangles, 'impostor', 'auto'],
      images: 'ktx2',
      alsoWrites: [
        {
          file: `${name}-impostor.ktx2`,
          made: `${name}-impostor.png`,
          ktx2: IMPOSTOR_KTX2,
        },
        // #630: the same eight views' normals, so the runtime lights the far
        // band by the world's sun rather than by the script's.
        {
          file: `${name}-impostor-normals.ktx2`,
          made: `${name}-impostor-normals.png`,
          ktx2: IMPOSTOR_NORMALS_KTX2,
          modified: `the eight views of the full scan the impostor strip is rendered from, as NORMALS: Cycles' normal pass on one thread, in the plant's own frame in three's axes (x across, y up, z the model's front), encoded n * 0.5 + 0.5 with the background the zero vector`,
        },
      ],
    },
    modified: `one object of the pack (${object}); foliage thinned by whole cards and each survivor grown, wood collapse-decimated, textures downsized to 512 px and roughness maps dropped, ambient occlusion baked into a vertex colour; an eight-view impostor strip rendered from the full scan before any of that; then ${GLB_IMAGES_WORDS}`,
  };
}

/**
 * A tree's middle level of detail — #617. The same script on the same pinned
 * input as {@link tree}, a second time at a lower budget, with no impostor and
 * **no images**: the runtime pairs each part with the near file's part of the
 * same material name and wears that part's maps, so the level costs no texture
 * memory and no second copy of a map in the build. Its cards are thinned from
 * the same seeded order as the near file's, so it keeps a subset of them.
 */
function middle(name: string, from: string, object: string, triangles: string): OutputSpec {
  return {
    file: `${name}-middle.glb`,
    from,
    recipe: {
      how: 'blender',
      script: TREE_SCRIPT,
      args: [object, triangles, 'none', 'auto', 'nomaps'],
    },
    modified: `one object of the pack (${object}), as the tree's middle level of detail: foliage thinned by whole cards and each survivor grown, wood collapse-decimated or, where that stalls, thinned by whole pieces with the largest kept, to at most ${triangles} triangles in all; ambient occlusion baked into a vertex colour, and every image dropped — it wears the near file's maps`,
  };
}

/**
 * A generated tree's full level, with the impostor strips its run renders —
 * #1283, and since #5002 of every tree.
 */
function generatedFull(tree: GeneratedTree): OutputSpec {
  const species = speciesOf(tree);
  const [frameW, frameH] = species.impostor.frame;
  const [normalW, normalH] = species.impostor.normalFrame;
  return {
    file: `${tree.name}.glb`,
    from: GENERATED_FROM,
    recipe: {
      how: 'generated',
      tree: tree.name,
      level: 'full',
      images: 'ktx2',
      alsoWrites: [
        {
          file: `${tree.name}-impostor.ktx2`,
          made: `${tree.name}-impostor.png`,
          ktx2: IMPOSTOR_KTX2,
          modified: `an eight-view impostor strip of the generated tree's full level, each view ${String(frameW)} by ${String(frameH)} px, rendered by Cycles on one thread before its maps are downsized`,
        },
        {
          file: `${tree.name}-impostor-normals.ktx2`,
          made: `${tree.name}-impostor-normals.png`,
          ktx2: IMPOSTOR_NORMALS_KTX2,
          modified: `the eight views of the generated tree's full level the impostor strip is rendered from, as NORMALS, each view ${String(normalW)} by ${String(normalH)} px: Cycles' normal pass on one thread, in the tree's own frame in three's axes (x across, y up, z the model's front), encoded n * 0.5 + 0.5 with the background the zero vector`,
        },
      ],
    },
    modified: `${species.words}, generated at the size wanted and neither decimated nor thinned: its wood and leaf cards are what ${PINNED_EZ_TREE} made from the seed ${String(tree.seed)} and the ${species.id} parameters in ${GENERATED_TREES_PATH}, scaled to metres; each leaf card ${'rects' in species.sprig ? `drawn from ${String(new Set(species.sprig.leaves.map((leaf) => leaf.cell)).size)} of ${species.sprig.source}'s photographed sprigs, each taken from its own rectangle of the twig atlas` : `a sprig drawn from ${species.sprig.source}'s scanned leaves`}, cut out by that atlas's own opacity map and toned by ${species.sprig.tone.join(', ')}, at ${String(species.sprig.pixels)} px with its normals at ${String(species.sprig.normalPixels)} px; ${species.bark.source}'s colour and normal maps downsized to ${String(species.bark.pixels)} px and its other maps dropped; ambient occlusion baked into a vertex colour; then ${GLB_IMAGES_WORDS}`,
  };
}

/** A generated tree's middle level: the same tree made again at a lower budget — #1283, #617. */
function generatedMiddle(tree: GeneratedTree): OutputSpec {
  const species = speciesOf(tree);
  return {
    file: `${tree.name}-middle.glb`,
    from: GENERATED_FROM,
    recipe: { how: 'generated', tree: tree.name, level: 'middle' },
    modified: `the same tree generated again as its middle level of detail, by ${PINNED_EZ_TREE} from the same seed ${String(tree.seed)} and ${species.id} parameters in ${GENERATED_TREES_PATH}: fewer sides round each branch, the wood deeper than level ${String(species.middle.deepestWood)} left out, and one leaf card in ${String(species.middle.leafEvery)} kept and enlarged ${String(species.middle.leafGrowth)} times about the point it grows from; ambient occlusion baked into a vertex colour, and no image — it wears the full level's maps`,
  };
}

/**
 * One digest for everything a generated tree was made from — #1283, ADR 0049
 * D-1: {@link inputDigest} over the geometry its seed and parameters make at
 * each level (`generated-trees.ts` §`geometryDigest`, named
 * `generated-trees.ts#<tree>.<level>`), the numbers of each level's run that
 * only Blender reads (§`runNumbersDigest`, named `…#<tree>.<level>.run`), and
 * every locked file of the assets it wears, each under its source's id. So a row moves when a parameter, the seed, the generator, or
 * either download does.
 *
 * ⚠️ **The `.run` lines are what make "a parameter" true.** The geometry
 * moves only for a number the GENERATOR reads. The sprig's shoots, its
 * atlas's grid and turn, its tone and every map's size are read by Blender
 * alone, and until #1289's review one of them could be edited with every
 * test green and stale files committed — CI has no Blender to run `--check`.
 * `species` is the tree's own unless a test hands it another.
 */
export function generatedInputDigest(
  tree: GeneratedTree,
  lock: InputLock,
  species: GeneratedSpecies = speciesOf(tree),
): string {
  const locked = (id: string): LockedSource => {
    const source = lock.sources.find((each) => each.id === id);
    if (source === undefined) throw new Error(`${tree.name}: ${id} is not in the lock`);
    return source;
  };
  return inputDigest([
    ...(['full', 'middle'] as const).flatMap((level) => [
      { path: `generated-trees.ts#${tree.name}.${level}`, sha256: tree.geometry[level] },
      {
        path: `generated-trees.ts#${tree.name}.${level}.run`,
        sha256: runNumbersDigest(tree, level, species),
      },
    ]),
    // Once each: the fir's bark and sprigs are one Poly Haven asset (#1294).
    ...[...new Set([species.bark.source, species.sprig.source])].flatMap((id) =>
      locked(id).files.map((file) => ({ path: `${id}/${file.path}`, sha256: file.sha256 })),
    ),
  ]);
}

/** A plant with no impostor: a shrub stands in the near field or not at all. */
function plant(
  name: string,
  from: string,
  object: string,
  triangles: string,
  foliage: 'auto' | 'all' | 'solid' = 'all',
  /** #4669: how much of its baked occlusion it keeps, where that is not all of it. */
  occlusionShare?: number,
  /** #4669: the scan's own opacity map, beside its glTF, where its glTF leaves it out. */
  cutOut?: string,
): OutputSpec {
  // #4669: what was done to it, by how its foliage was cut down. `all` is the
  // sentence `shrub_02`'s rows have always carried, to the letter.
  const cut = {
    all: 'foliage thinned by whole cards and each survivor grown',
    auto: 'its wood collapse-decimated, its foliage thinned by whole cards and each survivor grown',
    solid: `the whole plant, whose leaves are modelled surfaces, welded and collapse-decimated to about ${triangles} triangles`,
  }[foliage];
  return {
    file: `${name}.glb`,
    from,
    recipe: {
      how: 'blender',
      script: TREE_SCRIPT,
      // The script's own defaults where no share is named, so the two shrubs
      // made before #4669 are run by the arguments they always were.
      args:
        occlusionShare === undefined
          ? [object, triangles, 'none', foliage]
          : [
              object,
              triangles,
              'none',
              foliage,
              'maps',
              String(occlusionShare),
              ...(cutOut === undefined ? [] : [cutOut, 'rounded']),
            ],
      images: 'ktx2',
    },
    modified: `one object of the pack (${object}); ${cut}, textures downsized to 512 px and roughness maps dropped, ambient occlusion baked into a vertex colour${occlusionShare === undefined ? '' : ` and ${String(occlusionShare)} of it kept`}${cutOut === undefined ? '' : `; its leaves cut out by the scan's own opacity map (${cutOut}), which its glTF leaves out, written into its colour map's alpha with each leaf's colour bled past its edge, and its materials made the one that reads it; its normals rounded to the plant's own shape and its faces wound to agree`}; then ${GLB_IMAGES_WORDS}`,
  };
}

/** Every file the pipeline writes into {@link OUTPUT_DIRECTORY}, impostors included. */
export function shippedFiles(): readonly string[] {
  return OUTPUTS.flatMap((output) => [
    output.file,
    ...alsoWritten(output.recipe).map((also) => also.file),
  ]);
}

/** Why a source was refused, or the evidence that it was not. */
export type LicenceVerdict =
  | {
      readonly kept: true;
      readonly licence: KeptLicence;
      readonly evidence: string;
      /** How the page says the asset was made, where the source says — #1274, ambientCG's. */
      readonly technique?: string;
    }
  | { readonly kept: false; readonly reason: string };

/**
 * Whether a source may be kept, given the text of its licence page.
 *
 * Refuses a barred host, a URL no admitted source owns ({@link admission}), a
 * page that does not carry the phrase, and — however
 * the phrase reads — a page that also names a non-commercial, no-derivatives or
 * share-alike term, because a page can carry the CC0 phrase for one file and a
 * stricter licence for the one being fetched. ADR 0026 D-4 excludes all three.
 *
 * ⚠️ **The one door, whatever the origin** — #1274: an ambientCG asset is held
 * to {@link ambientCgVerdict}, which asks all of this and more, from HERE, so
 * `fetch-assets.ts` cannot keep one on the general checks alone by calling the
 * wrong function.
 */
export function licenceVerdict(source: AssetSource, pageText: string): LicenceVerdict {
  if (source.origin.from === 'ambientcg') return ambientCgVerdict(source, pageText);
  if (source.origin.from === 'placed' && source.origin.sketchfab !== undefined) {
    return sketchfabVerdict(source, pageText);
  }
  return statedLicence(source, pageText);
}

/** {@link licenceVerdict}'s checks of the page's own words, which every origin shares. */
function statedLicence(source: AssetSource, pageText: string): LicenceVerdict {
  const asked: [string, 'licence' | 'file'][] = [
    [source.licencePage, 'licence'],
    ...fixedUrls(source).map((url): [string, 'file'] => [url, 'file']),
  ];
  for (const [url, as] of asked) {
    const verdict = admission(url, as);
    if (!verdict.admitted) return { kept: false, reason: `${source.id}: ${verdict.reason}` };
  }
  if (!pageText.includes(source.licencePhrase)) {
    return {
      kept: false,
      reason: `${source.id}: ${source.licencePage} does not state "${source.licencePhrase}"`,
    };
  }
  if (/\bCC[- ]BY[- ](?:[A-Z]+-)*(?:NC|ND|SA)\b/i.test(pageText)) {
    return {
      kept: false,
      reason: `${source.id}: the licence page names a NC, ND or SA licence`,
    };
  }
  return { kept: true, licence: source.licence, evidence: source.licencePhrase };
}

function fixedUrls(source: AssetSource): readonly string[] {
  if (source.origin.from === 'urls') return source.origin.files.map((file) => file.url);
  if (source.origin.from === 'archive') return [source.origin.url];
  if (source.origin.from === 'ambientcg') return [ambientCgArchive(source).url];
  if (source.origin.from === 'placed') return [source.origin.page];
  return [];
}

/** A file resolved to a URL, with whatever integrity check its origin offers. */
export interface ResolvedFile {
  readonly path: string;
  readonly url: string;
  readonly md5?: string | undefined;
  readonly size?: number | undefined;
  readonly mustContain?: string | undefined;
}

/** The part of Poly Haven's `/files/{id}` answer that is read. */
interface PolyHavenFile {
  readonly url: string;
  readonly md5: string;
  readonly size: number;
  readonly include?: Readonly<Record<string, { url: string; md5: string; size: number }>>;
}

/**
 * The files to fetch for a Poly Haven asset, from its `/files/{id}` answer.
 *
 * Throws when a requested map or resolution is not offered: a silently shorter
 * download is a vacuous pass in a new place — the road would ship with no
 * normal map and nothing would say so.
 */
export function polyHavenFiles(
  id: string,
  select: PolyHavenSelection,
  answer: Readonly<Record<string, unknown>>,
): readonly ResolvedFile[] {
  const pick = (path: readonly string[]): PolyHavenFile => {
    let node: unknown = answer;
    for (const key of path) {
      node =
        typeof node === 'object' && node !== null
          ? (node as Record<string, unknown>)[key]
          : undefined;
    }
    if (
      typeof node !== 'object' ||
      node === null ||
      typeof (node as PolyHavenFile).url !== 'string'
    ) {
      throw new Error(`${id}: Poly Haven offers no ${path.join('/')}`);
    }
    return node as PolyHavenFile;
  };
  const one = (file: PolyHavenFile): ResolvedFile => ({
    path: file.url.slice(file.url.lastIndexOf('/') + 1),
    url: file.url,
    md5: file.md5,
    size: file.size,
  });
  switch (select.type) {
    case 'hdri':
      return [one(pick(['hdri', select.resolution, 'hdr']))];
    case 'texture':
    case 'maps':
      return select.maps.map((map) => one(pick([map, select.resolution, 'jpg'])));
    case 'model': {
      const gltf = pick(['gltf', select.resolution, 'gltf']);
      const included = Object.entries(gltf.include ?? {}).map(([path, file]) => ({
        path,
        url: file.url,
        md5: file.md5,
        size: file.size,
      }));
      const maps = (select.maps ?? []).map((map) => one(pick([map, select.resolution, 'jpg'])));
      return [one(gltf), ...included, ...maps];
    }
  }
}

/**
 * Whether a relative path from a remote answer may be written under the output
 * directory. A traversal is refused, never normalised.
 */
export function safeRelativePath(path: string): boolean {
  if (path.length === 0 || path.startsWith('/') || path.includes('\\')) return false;
  return path.split('/').every((segment) => segment !== '..' && segment !== '' && segment !== '.');
}

/** One downloaded file, as `inputs.lock.json` records it. */
export interface LockedFile {
  readonly path: string;
  readonly url: string;
  readonly bytes: number;
  readonly sha256: string;
}

/** One source, as `inputs.lock.json` records it. */
export interface LockedSource {
  readonly id: string;
  readonly licence: KeptLicence;
  readonly licencePage: string;
  readonly evidence: string;
  /** The date the licence page was read and the files were downloaded. */
  readonly read: string;
  /** Who made it, as the source names them — recorded even where CC0 asks for nothing. */
  readonly authors: string;
  /**
   * How the source's own page said the asset was made, read with its licence —
   * #1274, for an ambientCG asset: {@link AMBIENTCG_TECHNIQUES_KEPT}.
   */
  readonly technique?: string;
  readonly files: readonly LockedFile[];
}

/**
 * Why a file that was just downloaded is not the one the lock records, or
 * nothing — the digest lock, ADR 0026 D-5, as one sentence `fetch-assets.ts`
 * throws: a file the lock does not name at all, or one whose SHA-256 is not
 * the one recorded. `--lock` is the only way past it, and that is a decision
 * to re-base the realistic world on new inputs.
 */
export function lockFault(
  id: string,
  path: string,
  sha256: string,
  locked: Pick<LockedSource, 'files'> | undefined,
): string | undefined {
  const was = locked?.files.find((each) => each.path === path);
  return was !== undefined && was.sha256 === sha256
    ? undefined
    : `${id}/${path}: not the input the lock records (${was?.sha256 ?? 'absent'}, got ${sha256}); run with --lock only if re-basing on new inputs is intended`;
}

/** `inputs.lock.json`. */
export interface InputLock {
  readonly sources: readonly LockedSource[];
}

/**
 * One digest for everything a derived asset was made from: SHA-256 over the
 * lines `<sha256>  <path>\n`, sorted by path — the shape `shasum -a 256` prints,
 * so it can be reproduced by hand from a directory of downloads with
 * `shasum -a 256 $(find . -type f | sort) | … | shasum -a 256`.
 *
 * ⚠️ **Sorted by path**, so the order an API happened to list files in cannot
 * move it; and the path is in it, so two files swapping contents does.
 */
export function inputDigest(files: readonly Pick<LockedFile, 'path' | 'sha256'>[]): string {
  const canonical = [...files]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((file) => `${file.sha256}  ${file.path}\n`)
    .join('');
  return createHash('sha256').update(canonical).digest('hex');
}

/**
 * {@link inputDigest} over several sources' files at once — #623, for a run
 * that reads more than one: each path is prefixed with its source's id, so a
 * file of one source cannot stand in for the same path in another.
 */
export function sourcesDigest(
  sources: readonly {
    readonly id: string;
    readonly files: readonly Pick<LockedFile, 'path' | 'sha256'>[];
  }[],
): string {
  return inputDigest(
    sources.flatMap((source) =>
      source.files.map((file) => ({ path: `${source.id}/${file.path}`, sha256: file.sha256 })),
    ),
  );
}

/**
 * Poly Haven's `/info/{id}` `authors` field — name to role — as one line:
 * `Rob Tuytel (scanning, processing); Rico Cilliers (cleanup, processing)`.
 * Throws when there is none: an asset whose maker nobody recorded is one whose
 * provenance is half written.
 */
export function polyHavenAuthors(id: string, info: Readonly<Record<string, unknown>>): string {
  const authors = info['authors'];
  if (typeof authors !== 'object' || authors === null || Object.keys(authors).length === 0) {
    throw new Error(`${id}: Poly Haven names no author`);
  }
  return Object.entries(authors as Record<string, unknown>)
    .map(([name, role]) => (typeof role === 'string' ? `${name} (${role})` : name))
    .join('; ');
}

/** What `ASSETS.toml` records for one shipped file, as key–value pairs in its order. */
export type AssetRecord = readonly (readonly [string, string])[];

/**
 * The `ASSETS.toml` entry for one shipped file, from the pipeline's own table,
 * the lock and the file's digest — what `provenance.test.ts` holds the manifest
 * to, and what `process-assets.ts --records` prints to paste in.
 *
 * ⚠️ **Derived from the table rather than typed beside it**: an entry written
 * by hand would be a second statement of which script made a file, and the one
 * place two statements can disagree unnoticed is a manifest nobody reads.
 */
export function assetRecord(file: string, lock: InputLock, sha256: string): AssetRecord {
  const output = OUTPUTS.find(
    (each) => each.file === file || alsoWritten(each.recipe).some((also) => also.file === file),
  );
  if (output === undefined) throw new Error(`${file}: no pipeline output makes it`);
  if (output.recipe.how === 'generated') return generatedRecord(file, output, lock, sha256);
  if (output.recipe.how === 'modelled') {
    const script = `${PIPELINE_DIRECTORY}${output.recipe.script}`;
    const modules = output.recipe.modules ?? [];
    const issue = String(output.recipe.issue);
    // A map the run wrote beside the model says what it is itself.
    const also = alsoWritten(output.recipe).find((each) => each.file === file);
    return [
      ['path', `${OUTPUT_DIRECTORY}/${file}`],
      [
        'source',
        `This repository, #${issue} (https://github.com/openzigs/onyourleft/issues/${issue}) — modelled in Blender from the numbers in ${script}${modules.length === 0 ? '' : ' and its modules'}. Nothing was downloaded, scanned, traced, generated by a model or derived from another product's appearance (ADR 0009, ADR 0026 D-4)`,
      ],
      ['licence', 'CC0-1.0'],
      ['read', output.recipe.on],
      ['sha256', sha256],
      ['modified', also?.modified ?? output.modified ?? ''],
      ['input', script],
      ['inputsha256', modelledDigest(output.recipe.script, modules)],
      ['script', script],
      ['tool', also === undefined ? PINNED_BLENDER : `${PINNED_BLENDER}, then ${PINNED_KTX}`],
    ];
  }
  if (output.recipe.how === 'signs') {
    return [
      ['path', `${OUTPUT_DIRECTORY}/${file}`],
      [
        'source',
        `This repository, #3279 — drawn from arithmetic by ${PIPELINE_DIRECTORY}${SIGN_ATLAS_SCRIPT} for the road signs, to the layout src/game/road-signs.ts states. Nothing was downloaded, traced, generated by a model or derived from another product's appearance, and no national sign design was copied (ADR 0009, ADR 0026 D-4)`,
      ],
      ['licence', 'CC0-1.0'],
      ['read', SIGNS_DRAWN_ON],
      ['sha256', sha256],
      ['modified', output.modified ?? ''],
      ['input', `${PIPELINE_DIRECTORY}${SIGN_ATLAS_SCRIPT}`],
      ['inputsha256', signAtlasDigest(drawSignAtlas())],
      ['script', `${PIPELINE_DIRECTORY}${SIGN_ATLAS_SCRIPT}`],
      ['tool', DRAWN_TOOL],
    ];
  }
  if (output.recipe.how === 'bare-trees') {
    return [
      ['path', `${OUTPUT_DIRECTORY}/${file}`],
      [
        'source',
        `This repository, #4860 — drawn by ${PIPELINE_DIRECTORY}${BARE_TREES_SCRIPT} from the geometry of its own generated trees (#1283), which ${PINNED_EZ_TREE} (MIT, https://github.com/dgreenheck/ez-tree) makes from the seeds and parameters committed in ${GENERATED_TREES_PATH}, and from the twigs and colours in src/game/bare-trees.ts. None of the generator's own images is taken, and nothing was downloaded, photographed, scanned, traced, generated by a model or derived from another product's appearance (ADR 0009, ADR 0049 D-1, D-2)`,
      ],
      ['licence', 'CC0-1.0'],
      ['read', BARE_TREES_DRAWN_ON],
      ['sha256', sha256],
      ['modified', output.modified ?? ''],
      ['input', `${PIPELINE_DIRECTORY}${BARE_TREES_SCRIPT}`],
      ['inputsha256', bareTreesDigest()],
      ['script', `${PIPELINE_DIRECTORY}${BARE_TREES_SCRIPT}`],
      ['tool', `${PINNED_EZ_TREE} under Node.js 26 (.nvmrc), then ${PINNED_KTX}`],
    ];
  }
  if (output.recipe.how === 'grown') {
    return [
      ['path', `${OUTPUT_DIRECTORY}/${file}`],
      [
        'source',
        `This repository, #3322 — drawn from arithmetic by ${PIPELINE_DIRECTORY}${GROWN_MAPS_SCRIPT} for the trees and bushes grown in code, to the layout src/game/grown-maps.ts states. Nothing was downloaded, photographed, scanned, traced, generated by a model or derived from another product's appearance (ADR 0009, ADR 0026 D-4)`,
      ],
      ['licence', 'CC0-1.0'],
      ['read', GROWN_MAPS_DRAWN_ON],
      ['sha256', sha256],
      ['modified', output.modified ?? ''],
      [
        'input',
        `${PIPELINE_DIRECTORY}${GROWN_MAPS_SCRIPT}#${output.recipe.subject}-${output.recipe.map}`,
      ],
      ['inputsha256', grownDigest(output.recipe.subject, output.recipe.map)],
      ['script', `${PIPELINE_DIRECTORY}${GROWN_MAPS_SCRIPT}`],
      ['tool', DRAWN_TOOL],
    ];
  }
  if (output.recipe.how === 'wordmark') {
    return [
      ['path', `${OUTPUT_DIRECTORY}/${file}`],
      ['source', WORDMARK_SOURCE_WORDS],
      ['licence', 'CC-BY-4.0'],
      ['read', WORDMARK_READ],
      ['sha256', sha256],
      ['creator', WORDMARK_CREATOR],
      ['url', WORDMARK_URL],
      ['modified', output.modified ?? ''],
      ['input', WORDMARK_SOURCE],
      ['inputsha256', WORDMARK_SOURCE_SHA256],
      ['script', WORDMARK_SCRIPT],
      ['tool', WORDMARK_TOOL],
    ];
  }
  const source = lock.sources.find((each) => each.id === output.from);
  if (source === undefined) throw new Error(`${file}: ${output.from} is not in the lock`);
  const path = `${OUTPUT_DIRECTORY}/${file}`;
  // #1274: an ambientCG asset says so, and says how its page said it was made.
  const from = SOURCES.find((each) => each.id === source.id)?.origin;
  const placedFrom = from?.from === 'placed' ? from : undefined;
  const origin =
    source.id === 'makehuman'
      ? 'MakeHuman'
      : source.id === 'microsoft-rocketbox'
        ? `Microsoft’s Rocketbox library (https://github.com/microsoft/Microsoft-Rocketbox) at commit ${ROCKETBOX_COMMIT}`
        : from?.from === 'ambientcg'
          ? 'ambientCG'
          : placedFrom !== undefined
            ? `${placedFrom.host} (${placedFrom.downloadedBy === undefined ? 'the owner’s download' : `downloaded by ${placedFrom.downloadedBy}`}, #${String(placedFrom.issue)})`
            : 'Poly Haven';
  const by =
    source.technique === undefined
      ? source.authors
      : `${source.authors} (its own page: made by ${source.technique})`;
  // #1585: a house model is credited by its title and its page, as CC BY asks.
  const titled = (id: string, authors: string): string => {
    const model = HOUSE_MODEL_SOURCES.find((each) => each.id === id);
    return model === undefined
      ? `${id} by ${authors}`
      : `“${model.title}” (${id}) by ${authors}, ${model.page}`;
  };
  // #623: a run that reads a second source names it, and digests it too.
  const also =
    output.recipe.how === 'blender'
      ? (output.recipe.alsoReads ?? []).map((id) => {
          const read = lock.sources.find((each) => each.id === id);
          if (read === undefined) throw new Error(`${file}: ${id} is not in the lock`);
          return read;
        })
      : [];
  if (output.recipe.how === 'verbatim') {
    const recipe = output.recipe;
    const upstream = source.files.find((each) => each.path === recipe.file);
    if (upstream === undefined) throw new Error(`${file}: the lock records no ${recipe.file}`);
    return [
      ['path', path],
      ['source', `${origin}, ${source.id} by ${by}; upstream bytes, unmodified — ${upstream.url}`],
      ['licence', source.licence],
      ['read', source.read],
      ['sha256', sha256],
    ];
  }
  const recipe = output.recipe;
  const impostor =
    recipe.how === 'blender'
      ? (recipe.alsoWrites ?? []).find((also) => also.file === file)
      : undefined;
  // #618: a file that passed through the encoder names it as well as Blender.
  // #2485: a second file the run wrote is encoded only where its own step says.
  const encoded =
    impostor !== undefined
      ? impostor.ktx2 !== undefined
      : recipe.how === 'ktx2' ||
        (recipe.how === 'blender' && (recipe.ktx2 !== undefined || recipe.images === 'ktx2'));
  const tool =
    recipe.how === 'ktx2'
      ? PINNED_KTX
      : encoded
        ? `${PINNED_BLENDER}, then ${PINNED_KTX}`
        : PINNED_BLENDER;
  // #618's review: `script` is ONE path — ASSET007 checks a single committed
  // file, and the manifest's two readers (`check-repo-rules.sh` and
  // `credits/manifest.ts`) hold no list — so a two-step row names its first
  // step there, the Blender script that read the recorded input, and its
  // second in `modified`, where a reader making it again looks for what was
  // done. `provenance.test.ts` holds that the file named is committed.
  const second = recipe.how === 'blender' && encoded ? `${KTX2_STEP_WORDS}${KTX2_SCRIPT_PATH}` : '';
  const encoding = impostor?.ktx2 === undefined ? '' : `; then ${encodingWords(impostor.ktx2)}`;
  const described =
    impostor === undefined
      ? (output.modified ?? '')
      : `${impostor.modified ?? 'an eight-view impostor strip of one object of the pack, rendered from the full scan'}${encoding}`;
  const alsoFrom = also
    .map(
      (each) =>
        `, and ${titled(each.id, each.authors)}, its licence read on ${each.read} at ${each.licencePage}`,
    )
    .join('');
  // #1585: a CC-BY-4.0 file records whom it credits and the link (ASSET006).
  const placed = SOURCES.find((each) => each.id === source.id)?.origin;
  // #2540: a CC0 file whose output names a credit records it too, as the
  // stylised world's Kenney rows do, though CC0 asks for none.
  // #968: a map that carries the owner's mark credits the owner, under the
  // mark's licence, whatever its source's.
  const owners = impostor?.wearsOwnersMark === true;
  const credit = owners
    ? [
        ['creator', JERSEY_MARK_CREATOR],
        ['url', JERSEY_MARK_URL],
      ]
    : source.licence !== 'CC-BY-4.0' && output.credit === undefined
      ? []
      : [
          ['creator', output.credit?.creator ?? source.authors],
          [
            'url',
            output.credit?.url ?? (placed?.from === 'placed' ? placed.page : source.licencePage),
          ],
        ];
  return [
    ['path', path],
    [
      'source',
      `${origin}, ${titled(source.id, by)}${alsoFrom}${owners ? `, wearing ${JERSEY_MARK_SOURCE_WORDS}` : ''}; made by this repository's asset pipeline (#430) from the files inputs.lock.json records`,
    ],
    ['licence', owners ? 'CC-BY-4.0' : source.licence],
    ['read', source.read],
    ['sha256', sha256],
    ...(credit as [string, string][]),
    ['modified', `${described}${second}`],
    ['input', [source, ...also].map((each) => each.licencePage).join(' and ')],
    [
      'inputsha256',
      also.length === 0 ? inputDigest(source.files) : sourcesDigest([source, ...also]),
    ],
    ['script', `${PIPELINE_DIRECTORY}${recipe.how === 'ktx2' ? KTX2_SCRIPT : recipe.script}`],
    ['tool', tool],
  ];
}

/**
 * The `ASSETS.toml` entry for one file of a generated tree — #1283, ADR 0049
 * D-1: **this repository's own work, dedicated `CC0-1.0`, naming the generator
 * and its version**, as the bicycle's drawn maps are recorded, and naming the
 * ambientCG or Poly Haven assets it wears with what each one's own page said.
 */
function generatedRecord(
  file: string,
  output: OutputSpec,
  lock: InputLock,
  sha256: string,
): AssetRecord {
  if (output.recipe.how !== 'generated') throw new Error(`${file}: not a generated tree`);
  const recipe = output.recipe;
  const tree = GENERATED_TREES.find((each) => each.name === recipe.tree);
  if (tree === undefined) throw new Error(`${file}: no generated tree ${recipe.tree}`);
  const species = speciesOf(tree);
  const worn = [...new Set([species.bark.source, species.sprig.source])].map((id) => {
    const source = lock.sources.find((each) => each.id === id);
    if (source === undefined) throw new Error(`${file}: ${id} is not in the lock`);
    return source;
  });
  const strip = (recipe.alsoWrites ?? []).find((also) => also.file === file);
  const encoded = strip !== undefined || recipe.images === 'ktx2';
  const described =
    strip === undefined
      ? (output.modified ?? '')
      : `${strip.modified ?? ''}; then ${encodingWords(strip.ktx2)}`;
  // An ambientCG page says how the asset was made; a Poly Haven asset's API
  // names who photographed and modelled it (#1294).
  const wears = worn
    .map((each) =>
      each.id in POLY_HAVEN_TREE_MAPS
        ? `Poly Haven's ${each.id} (${each.licence}; its own page, read on ${each.read}: by ${each.authors})`
        : `ambientCG's ${each.id} (${each.licence}; its own page, read on ${each.read}: made by ${each.technique ?? 'nothing it names'})`,
    )
    .join(' and ');
  return [
    ['path', `${OUTPUT_DIRECTORY}/${file}`],
    [
      'source',
      `This repository, ${species.adoptedBy} — a tree generated by ${PINNED_EZ_TREE} (MIT, https://github.com/dgreenheck/ez-tree), a deterministic generator run from the seed and parameters committed in ${GENERATED_TREES_PATH}, wearing ${wears}. None of the generator's own images is taken, and nothing is the output of a trained model (ADR 0049 D-1, D-2)`,
    ],
    ['licence', 'CC0-1.0'],
    [
      'read',
      worn
        .map((each) => each.read)
        .sort()
        .at(-1) ?? '',
    ],
    ['sha256', sha256],
    ['modified', `${described}${encoded ? `${KTX2_STEP_WORDS}${KTX2_SCRIPT_PATH}` : ''}`],
    [
      'input',
      [`${GENERATED_TREES_PATH}#${tree.name}`, ...worn.map((each) => each.licencePage)].join(
        ' and ',
      ),
    ],
    ['inputsha256', generatedInputDigest(tree, lock)],
    ['script', `${PIPELINE_DIRECTORY}${GENERATED_TREE_SCRIPT}`],
    ['tool', encoded ? `${GENERATED_TOOL}, then ${PINNED_KTX}` : GENERATED_TOOL],
  ];
}

/** One entry as the `ASSETS.toml` subset writes it. */
export function formatRecord(record: AssetRecord): string {
  return ['[[asset]]', ...record.map(([key, value]) => `${key} = "${value}"`)].join('\n');
}
