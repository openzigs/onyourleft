// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What is committed, what the manifest says about it, and what the pipeline
 * says it made — held to one another — #430, ADR 0026 D-5.
 *
 * Blender does not run in CI, so the half of D-5 that re-makes the bytes is
 * `process-assets.ts --check`, run by hand. This is the half that runs on every
 * pull request: that every realistic file is one the pipeline makes, that its
 * `ASSETS.toml` entry is the one the pipeline's own table and the input lock
 * produce — upstream page, input digest, script, tool and what was changed —
 * and that the lock itself is well formed. A row edited by hand, a file added
 * without a recipe, or a lock re-based without the manifest moving is red here.
 */

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parseAssetManifest } from '../../src/credits/manifest';
import {
  REALISTIC_BICYCLE_MAPS,
  REALISTIC_BICYCLE_MAP_NAMES,
  REALISTIC_GROWN_BARK,
  REALISTIC_GROWN_LEAVES,
  REALISTIC_BARE_TREES,
  REALISTIC_SIGN_ATLAS,
  REALISTIC_WORDMARK,
  grownMapFiles,
} from '../../src/game/realistic-assets';
import { GROWN_BARK_NAMES, GROWN_BARK_PIXELS, GROWN_LEAF_ATLAS } from '../../src/game/grown-maps';
import { BARE_ATLAS } from '../../src/game/bare-trees';
import { SIGN_ATLAS_PIXELS } from '../../src/game/road-sign-atlas';
import { fileKtx2Facts } from '../../src/game/realistic-bytes-testing';
import {
  WORDMARK_CREATOR,
  WORDMARK_HEIGHT,
  WORDMARK_SCRIPT,
  WORDMARK_SOURCE,
  WORDMARK_WIDTH,
} from '../brand/game-wordmark';

import { drawBicycleMap, pixelDigest } from './draw-bicycle-maps';
import { bareTreesDigest } from './draw-bare-trees';
import { drawSignAtlas, signAtlasDigest } from './draw-sign-atlas';
import { GENERATED_TREES, speciesOf } from './generated-trees';
import {
  AMBIENTCG_TECHNIQUES_KEPT,
  ambientCgArchive,
  assetRecord,
  DRAW_SCRIPT,
  DRAWN_TOOL,
  GENERATED_TOOL,
  GENERATED_TREE_SCRIPT,
  POLY_HAVEN_TREE_MAPS,
  GENERATED_TREES_PATH,
  generatedInputDigest,
  inputDigest,
  KTX2_SCRIPT,
  KTX2_SCRIPT_PATH,
  OUTPUT_DIRECTORY,
  OUTPUTS,
  PINNED_BLENDER,
  PINNED_EZ_TREE,
  PINNED_KTX,
  PIPELINE_DIRECTORY,
  RIDER_KIT,
  BARE_TREES_DRAWN_ON,
  BARE_TREES_SCRIPT,
  SIGN_ATLAS_SCRIPT,
  GROWN_MAPS_DRAWN_ON,
  GROWN_MAPS_SCRIPT,
  GROWN_MAP_OUTPUTS,
  grownDigest,
  grownMapFile,
  SIGNS_DRAWN_ON,
  RIDER_SCRIPT,
  shippedFiles,
  SOURCES,
  sourcesDigest,
  WORDMARK_TOOL,
  type InputLock,
} from './sources';

const REPOSITORY = fileURLToPath(new URL('../../../../', import.meta.url));
const lock = JSON.parse(
  readFileSync(join(REPOSITORY, 'apps/web/tools/realistic/inputs.lock.json'), 'utf8'),
) as InputLock;
const manifest = parseAssetManifest(readFileSync(join(REPOSITORY, 'ASSETS.toml'), 'utf8'));
const committed = readdirSync(join(REPOSITORY, OUTPUT_DIRECTORY)).sort();

const digest = (file: string): string =>
  createHash('sha256')
    .update(readFileSync(join(REPOSITORY, OUTPUT_DIRECTORY, file)))
    .digest('hex');

/**
 * Whether a Blender script reaches glTF's importer itself — however spelled:
 * spaced, aliased, or passed along (#900 item 1). Only a line that is wholly
 * a comment is skipped, so a script's own warning about the importer is not
 * a call.
 */
function callsTheImporter(source: string): boolean {
  return source
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'))
    .some((line) => /import_scene\.gltf\b/.test(line));
}

/**
 * #3322: the grown species' maps' digests, drawn as this file loads — as
 * `draw-sign-atlas.test.ts` draws its atlas — so that no one case below pays
 * for drawing the leaf atlas. `drawGrownMap` keeps each picture, so the
 * records the cases build afterwards read these.
 */
const GROWN_DIGESTS = new Map(
  GROWN_MAP_OUTPUTS.map(({ subject, map }) => [
    grownMapFile(subject, map),
    grownDigest(subject, map),
  ]),
);

describe('the realistic files and the pipeline that makes them', () => {
  it('commits exactly the files the pipeline makes, in both directions', () => {
    // A file dropped in by hand has no recipe; a recipe whose file is missing
    // ships nothing. Either is a derived asset nobody can make again.
    expect(committed).toEqual([...shippedFiles()].sort());
    expect(committed.length).toBeGreaterThan(10);
  });

  it('gives every file the ASSETS.toml entry its recipe and the lock produce', () => {
    expect(manifest.problems).toEqual([]);
    for (const file of committed) {
      const entry = manifest.entries.find((each) => each.path === `${OUTPUT_DIRECTORY}/${file}`);
      expect(entry, `${file} has no ASSETS.toml entry`).toBeDefined();
      const expected = Object.fromEntries(assetRecord(file, lock, digest(file)));
      const found = Object.fromEntries(
        Object.entries(entry ?? {}).filter(([, value]) => value !== undefined),
      );
      expect(found, file).toEqual(expected);
    }
  });

  it('records a derived file’s input as the digest of what the lock downloaded', () => {
    // The one number in a derived row nothing else in CI recomputes.
    for (const output of OUTPUTS) {
      // A drawn map has no download to digest: §"the bicycle's drawn maps";
      // nor has the wordmark: §"the game's wordmark".
      if (
        output.recipe.how === 'verbatim' ||
        output.recipe.how === 'drawn' ||
        // #3279: nor has the road signs' atlas: §"the road signs' atlas".
        output.recipe.how === 'signs' ||
        // #4860: nor has the bare broadleaves': §"the bare broadleaves' picture".
        output.recipe.how === 'bare-trees' ||
        // #3322: nor have the grown species' maps: §"the grown species' maps".
        output.recipe.how === 'grown' ||
        output.recipe.how === 'wordmark' ||
        // #1283: a generated tree's input is its numbers, held below.
        output.recipe.how === 'generated' ||
        // #4387: a modelled file's input is its script, held below.
        output.recipe.how === 'modelled'
      ) {
        continue;
      }
      const source = lock.sources.find((each) => each.id === output.from);
      const entry = manifest.entries.find(
        (each) => each.path === `${OUTPUT_DIRECTORY}/${output.file}`,
      );
      // #623: a run that reads a second source digests both, path by source.
      const also = output.recipe.how === 'blender' ? (output.recipe.alsoReads ?? []) : [];
      expect(entry?.inputsha256, output.file).toBe(
        also.length === 0
          ? inputDigest(source?.files ?? [])
          : sourcesDigest(
              [output.from, ...also].map((id) => ({
                id,
                files: lock.sources.find((each) => each.id === id)?.files ?? [],
              })),
            ),
      );
      // #618: a file that passed through the encoder names BOTH pinned tools
      // (or the encoder alone, for an upstream picture encoded); one that did
      // not — a tree's middle level, the rider — names Blender alone.
      const recipe = output.recipe;
      const encoded =
        recipe.how === 'ktx2' || recipe.ktx2 !== undefined || recipe.images === 'ktx2';
      expect(entry?.tool, output.file).toBe(
        recipe.how === 'ktx2'
          ? PINNED_KTX
          : encoded
            ? `${PINNED_BLENDER}, then ${PINNED_KTX}`
            : PINNED_BLENDER,
      );
    }
  });

  it('names BOTH scripts in a row made by Blender and then the encoder — #618’s review', () => {
    // ASSET007 checks one `script`, and the two manifest readers hold no list,
    // so the first step is `script` and the encoder is named in `modified`.
    // Without it, "can it be made again from the row" needs a reader to know
    // about a second file the row never mentions.
    const twoStep = manifest.entries.filter(
      (entry) => entry.tool === `${PINNED_BLENDER}, then ${PINNED_KTX}`,
    );
    expect(twoStep.length).toBeGreaterThan(0);
    expect(existsSync(join(REPOSITORY, KTX2_SCRIPT_PATH))).toBe(true);
    for (const entry of twoStep) {
      expect(entry.script, entry.path).toMatch(/\/blender\/[a-z_]+\.py$/);
      expect(entry.modified, entry.path).toContain(KTX2_SCRIPT_PATH);
    }
    // And a row that did not pass through the encoder does not claim it did.
    for (const entry of manifest.entries.filter((each) => each.tool === PINNED_BLENDER)) {
      expect(entry.modified ?? '', entry.path).not.toContain(KTX2_SCRIPT_PATH);
    }
  });

  it('names the kit’s numbers in every row the rider’s kit is drawn into — #623, #742’s review', () => {
    // ASSET007 checks one `script`, so `process_rider.py` is the rider's; the
    // kit's numbers live in a second committed file it imports, and every map
    // that file decides names it in `modified`, from the pipeline's own table.
    // `rider.glb` is not one of them: its helmet colours are the script's own.
    const rider = OUTPUTS.find(
      (output) => output.recipe.how === 'blender' && output.recipe.script === RIDER_SCRIPT,
    );
    if (rider?.recipe.how !== 'blender') throw new Error('no rider in the pipeline table');
    const maps = rider.recipe.alsoWrites ?? [];
    expect(maps).toHaveLength(3);
    expect(readFileSync(join(REPOSITORY, RIDER_KIT), 'utf8')).toMatch(
      /SPDX-License-Identifier: AGPL-3.0-or-later/,
    );
    for (const map of maps) {
      const entry = manifest.entries.find(
        (each) => each.path === `${OUTPUT_DIRECTORY}/${map.file}`,
      );
      expect(entry?.script, map.file).toBe(`${PIPELINE_DIRECTORY}${RIDER_SCRIPT}`);
      expect(entry?.modified, map.file).toContain(RIDER_KIT);
    }
  });

  it('ships no JPEG or PNG in the realistic set since #618: every texture is KTX2', () => {
    // The originals are REMOVED, not shipped beside the KTX2. The sky is the
    // one picture left, an HDR, out of #618's scope.
    const pictures = committed.filter((file) => /\.(?:jpe?g|png)$/i.test(file));
    expect(pictures).toEqual([]);
    expect(committed.filter((file) => file.endsWith('.ktx2')).length).toBeGreaterThanOrEqual(22);
  });

  it('names a committed script, carrying its header, for every derived file', () => {
    for (const output of OUTPUTS) {
      if (output.recipe.how === 'verbatim') continue;
      const recipe = output.recipe;
      // #966: the wordmark's script is the brand tool's, outside this directory.
      const name =
        recipe.how === 'wordmark'
          ? join('..', '..', '..', '..', WORDMARK_SCRIPT)
          : recipe.how === 'ktx2'
            ? KTX2_SCRIPT
            : recipe.how === 'drawn'
              ? DRAW_SCRIPT
              : recipe.how === 'signs'
                ? SIGN_ATLAS_SCRIPT
                : recipe.how === 'bare-trees'
                  ? BARE_TREES_SCRIPT
                  : recipe.how === 'grown'
                    ? GROWN_MAPS_SCRIPT
                    : recipe.how === 'generated'
                      ? GENERATED_TREE_SCRIPT
                      : recipe.script;
      const script = readFileSync(join(REPOSITORY, 'apps/web/tools/realistic', name), 'utf8');
      expect(script.split('\n').slice(0, 5).join('\n'), name).toContain(
        'SPDX-License-Identifier: AGPL-3.0-or-later',
      );
    }
  });

  it('finds the importer however a script reaches it — #900 item 1', () => {
    // `import_scene.gltf(` alone missed a space before the parenthesis and an
    // alias called later, and either would skip #696's rule.
    for (const source of [
      'bpy.ops.import_scene.gltf(filepath=p)',
      'bpy.ops.import_scene.gltf (filepath=p)',
      'load = bpy.ops.import_scene.gltf\nload(filepath=p)',
      'getattr(bpy.ops.import_scene.gltf, "__call__")(filepath=p)',
      'x = 1  # then bpy.ops.import_scene.gltf(filepath=p) on a line of code',
    ]) {
      expect(callsTheImporter(source), source).toBe(true);
    }
    // A line that is only a comment names it without calling it.
    for (const source of [
      '# Through `gltf_import.py`, never `bpy.ops.import_scene.gltf` itself',
      '    # bpy.ops.import_scene.gltf(filepath=p)',
      'bpy.ops.import_scene.gltfx(filepath=p)',
    ]) {
      expect(callsTheImporter(source), source).toBe(false);
    }
  });

  it('holds every module a Blender script imports from beside it, and imports every scan through one — #885’s review', () => {
    // ASSET007 checks the ONE `script` a row names, so a sibling module that
    // script imports — `rider_kit.py`, `gltf_import.py` — is held here: it is
    // in the tree and carries this directory's header. And a glTF is imported
    // only through `gltf_import.py`, so a script that called the importer
    // itself would skip #696's stable rule for a repeated triangle and the
    // guard that stops a run `mesh.validate()` decided.
    const directory = join(REPOSITORY, PIPELINE_DIRECTORY, 'blender');
    const scripts = readdirSync(directory).filter((file) => file.endsWith('.py'));
    const imported = new Set<string>();
    for (const file of scripts) {
      const source = readFileSync(join(directory, file), 'utf8');
      for (const match of source.matchAll(/^(?:from|import) ([a-z_]+)/gm)) {
        const name = match[1] ?? '';
        if (!scripts.includes(`${name}.py`)) continue;
        imported.add(`${name}.py`);
        // A sibling import leaves a `__pycache__` beside it unless bytecode
        // is off before it — a binary ASSET001 refused, found by this review's
        // own first `--check`. Since #900 the walk prunes `__pycache__` and
        // `.gitignore` names it; bytecode stays off so a run leaves the tree
        // as it found it.
        const before = source.slice(0, match.index);
        expect(before, `${file} imports ${name}`).toMatch(/^sys\.dont_write_bytecode = True$/m);
      }
      if (file !== 'gltf_import.py') {
        expect(callsTheImporter(source), file).toBe(false);
      }
    }
    // #1283: and `impostor.py`, the one strip both kinds of tree are rendered by;
    // #2493: and `rider_crash.py`, the rider's crash clip's moments.
    expect([...imported].sort()).toEqual([
      'gltf_import.py',
      'impostor.py',
      'rider_crash.py',
      'rider_kit.py',
    ]);
    for (const file of imported) {
      const source = readFileSync(join(directory, file), 'utf8');
      expect(source.split('\n').slice(0, 5).join('\n'), file).toContain(
        'SPDX-License-Identifier: AGPL-3.0-or-later',
      );
    }
    for (const script of ['process_tree.py', 'process_rock.py', 'process_generated_tree.py']) {
      expect(readFileSync(join(directory, script), 'utf8'), script).toMatch(
        /^from gltf_import import import_scan/m,
      );
    }
  });
});

describe('the bicycle’s drawn maps — #624', () => {
  const rowOf = (file: string): Readonly<Record<string, string | undefined>> =>
    (manifest.entries.find((each) => each.path === `${OUTPUT_DIRECTORY}/${file}`) ??
      {}) as Readonly<Record<string, string | undefined>>;

  it('records, as each map’s input, the digest of the pixels the drawing script draws TODAY', () => {
    // The decoded-pixel comparison `tools/icons/generate-icons.test.ts` makes,
    // one step earlier: the picture the encoder reads is redrawn here, in CI,
    // and its digest must be the one the committed KTX2 was made from. A
    // drawing changed without the maps being made again is red here; the
    // KTX2 bytes themselves are `process-assets.ts --check`'s.
    for (const map of REALISTIC_BICYCLE_MAP_NAMES) {
      const row = rowOf(REALISTIC_BICYCLE_MAPS[map]);
      expect(row['inputsha256'], map).toBe(pixelDigest(drawBicycleMap(map)));
      expect(row['input'], map).toBe(`apps/web/tools/realistic/${DRAW_SCRIPT}#${map}`);
      expect(row['script'], map).toBe(`apps/web/tools/realistic/${DRAW_SCRIPT}`);
      expect(row['tool'], map).toBe(DRAWN_TOOL);
      expect(row['licence'], map).toBe('CC0-1.0');
      // It says what the encoder did, and names the encoder's script.
      expect(row['modified'], map).toContain(KTX2_SCRIPT_PATH);
      expect(row['modified'], map).toContain(PINNED_KTX);
      // …and that nothing was fetched, traced or generated (ADR 0009, D-4).
      expect(row['source'], map).toContain('Nothing was downloaded');
    }
  });

  it('commits each map at the size it is drawn, UASTC and linear, with its whole mipmap chain', () => {
    for (const map of REALISTIC_BICYCLE_MAP_NAMES) {
      const drawn = drawBicycleMap(map);
      const facts = fileKtx2Facts(join(REPOSITORY, OUTPUT_DIRECTORY, REALISTIC_BICYCLE_MAPS[map]));
      expect(facts, map).toMatchObject({
        width: drawn.size,
        height: drawn.size,
        scheme: 'uastc',
        transfer: 'linear',
        levels: Math.log2(drawn.size) + 1,
      });
    }
  });

  it('is in no source and no lock: nothing was downloaded for it', () => {
    for (const map of REALISTIC_BICYCLE_MAP_NAMES) {
      const output = OUTPUTS.find((each) => each.file === REALISTIC_BICYCLE_MAPS[map]);
      expect(output?.recipe.how, map).toBe('drawn');
      expect(
        SOURCES.map((source) => source.id),
        map,
      ).not.toContain(output?.from);
      expect(
        lock.sources.map((source) => source.id),
        map,
      ).not.toContain(output?.from);
    }
  });
});

describe('the generated trees — #1283, ADR 0049 D-1', () => {
  const rowOf = (file: string): Readonly<Record<string, string | undefined>> =>
    (manifest.entries.find((each) => each.path === `${OUTPUT_DIRECTORY}/${file}`) ??
      {}) as Readonly<Record<string, string | undefined>>;
  /** A tree's rows: its two levels and, where it is its species' distant picture (#4640), its two strips. */
  const filesOf = (name: string): readonly string[] => [
    `${name}.glb`,
    `${name}-middle.glb`,
    ...(GENERATED_TREES.find((tree) => tree.name === name)?.distantAs === undefined
      ? [`${name}-impostor.ktx2`, `${name}-impostor-normals.ktx2`]
      : []),
  ];

  it('records no strip of a tree that is drawn far off as another, and says whose it is drawn as — #4640', () => {
    let hosted = 0;
    for (const tree of GENERATED_TREES) {
      const strips = [`${tree.name}-impostor.ktx2`, `${tree.name}-impostor-normals.ktx2`];
      const full = rowOf(`${tree.name}.glb`);
      if (tree.distantAs === undefined) {
        for (const strip of strips) expect(rowOf(strip)['path'], strip).toBeDefined();
        expect(full['modified'], tree.name).not.toContain('drawn far off as');
        continue;
      }
      hosted += 1;
      for (const strip of strips) {
        expect(rowOf(strip)['path'], strip).toBeUndefined();
        expect(committed, strip).not.toContain(strip);
      }
      expect(full['modified'], tree.name).toContain(
        `it has no impostor strip of its own and is drawn far off as ${tree.distantAs}'s`,
      );
    }
    expect(hosted).toBe(14);
  });

  it('records each as this repository’s own work, CC0-1.0, naming the generator and its version', () => {
    expect(GENERATED_TREES.length).toBeGreaterThan(0);
    for (const tree of GENERATED_TREES) {
      for (const file of filesOf(tree.name)) {
        const row = rowOf(file);
        expect(row['licence'], file).toBe('CC0-1.0');
        // The issue that adopted its species (ADR 0049 D-11): #1294 for the
        // fir, #4640 for the maple, the birch, the street tree and the pine.
        expect(row['source'], file).toContain(`This repository, ${speciesOf(tree).adoptedBy} —`);
        expect(['#1283', '#1294', '#4640']).toContain(speciesOf(tree).adoptedBy);
        expect(row['source'], file).toContain(PINNED_EZ_TREE);
        expect(row['source'], file).toContain('MIT, https://github.com/dgreenheck/ez-tree');
        expect(row['source'], file).toContain(GENERATED_TREES_PATH);
        // ADR 0049 D-1 and D-2, in the row's own words.
        expect(row['source'], file).toContain("None of the generator's own images is taken");
        expect(row['source'], file).toContain('nothing is the output of a trained model');
        expect(row['tool'], file).toContain(PINNED_EZ_TREE);
        expect(row['tool'], file).toContain(PINNED_BLENDER);
        expect(row['script'], file).toBe(`${PIPELINE_DIRECTORY}${GENERATED_TREE_SCRIPT}`);
      }
    }
  });

  it('names the assets each wears, ambientCG’s or Poly Haven’s, with what each one’s own page said', () => {
    let fromPolyHaven = 0;
    for (const tree of GENERATED_TREES) {
      const species = speciesOf(tree);
      for (const file of filesOf(tree.name)) {
        const row = rowOf(file);
        for (const id of [species.bark.source, species.sprig.source]) {
          const source = lock.sources.find((each) => each.id === id);
          expect(source, id).toBeDefined();
          if (id in POLY_HAVEN_TREE_MAPS) {
            // #1294: a Poly Haven asset's row names who made it, from its API,
            // and its own page — once, though it is the bark and the sprigs.
            fromPolyHaven += 1;
            const words = `Poly Haven's ${id} (CC0-1.0; its own page, read on ${source?.read ?? ''}: by ${source?.authors ?? ''})`;
            expect(row['source'], file).toContain(words);
            expect(row['source']?.split(words), file).toHaveLength(2);
            expect(row['input'], file).toContain(`https://polyhaven.com/a/${id}`);
            expect(source?.authors, id).toMatch(/\S/);
            expect(row['source'], file).not.toContain(`ambientCG's ${id} `);
            continue;
          }
          expect(row['source'], file).toContain(
            `ambientCG's ${id} (CC0-1.0; its own page, read on ${source?.read ?? ''}: made by ${source?.technique ?? ''})`,
          );
          expect(row['input'], file).toContain(`https://ambientcg.com/view?id=${id}`);
          expect(AMBIENTCG_TECHNIQUES_KEPT, id).toContain(source?.technique);
        }
        expect(row['input'], file).toContain(`${GENERATED_TREES_PATH}#${tree.name}`);
        // No file of another species' is named in this tree's row.
        for (const other of GENERATED_TREES.map(speciesOf)) {
          if (other.id === species.id) continue;
          expect(row['source'], file).not.toContain(`ambientCG's ${other.bark.source} `);
          expect(row['source'], file).not.toContain(`ambientCG's ${other.sprig.source} `);
          expect(row['source'], file).not.toContain(`Poly Haven's ${other.sprig.source} `);
        }
      }
    }
    // Non-vacuity: the three firs' and the three pines' sixteen rows — four
    // of the first of each and two of the others (eight, for two firs, until
    // #4640) — its bark and its sprigs in each.
    expect(fromPolyHaven).toBe(2 * (4 + 2 + 2) * 2);
  });

  it('records, as each row’s input, the digest of its committed numbers and its locked downloads', () => {
    for (const tree of GENERATED_TREES) {
      for (const file of filesOf(tree.name)) {
        expect(rowOf(file)['inputsha256'], file).toBe(generatedInputDigest(tree, lock));
      }
    }
  });

  it('names the encoder in exactly the rows that passed through it', () => {
    for (const tree of GENERATED_TREES) {
      // A tree drawn far off as another's has no strip rows (#4640).
      const [full, middle, ...strips] = filesOf(tree.name).map(rowOf);
      expect(strips).toHaveLength(tree.distantAs === undefined ? 2 : 0);
      for (const row of [full, ...strips]) {
        expect(row?.['tool']).toBe(`${GENERATED_TOOL}, then ${PINNED_KTX}`);
        expect(row?.['modified']).toContain(KTX2_SCRIPT_PATH);
      }
      // A middle level carries no image, so no encoder touched it.
      expect(middle?.['tool']).toBe(GENERATED_TOOL);
      expect(middle?.['modified']).not.toContain(KTX2_SCRIPT_PATH);
      expect(middle?.['modified']).toContain('no image');
      // And the words say it was generated at its size, not cut down to it.
      expect(full?.['modified']).toContain('neither decimated nor thinned');
      expect(full?.['modified']).toContain(`the seed ${String(tree.seed)}`);
      expect(middle?.['modified']).toContain(`the same seed ${String(tree.seed)}`);
    }
  });

  it('commits each strip at the frames its species asks for, the normals smaller, each with its mipmaps', () => {
    // #4640: the one tree of each species that is its distant picture.
    const pictures = GENERATED_TREES.filter((tree) => tree.distantAs === undefined);
    expect(pictures).toHaveLength(7);
    for (const tree of pictures) {
      const { frame, normalFrame } = speciesOf(tree).impostor;
      const colour = fileKtx2Facts(
        join(REPOSITORY, OUTPUT_DIRECTORY, `${tree.name}-impostor.ktx2`),
      );
      const normals = fileKtx2Facts(
        join(REPOSITORY, OUTPUT_DIRECTORY, `${tree.name}-impostor-normals.ktx2`),
      );
      expect(colour, tree.name).toMatchObject({
        width: frame[0] * 8,
        height: frame[1],
        scheme: 'etc1s',
        alpha: true,
        transfer: 'srgb',
      });
      expect(normals, tree.name).toMatchObject({
        width: normalFrame[0] * 8,
        height: normalFrame[1],
        scheme: 'uastc',
        transfer: 'linear',
      });
      // One coordinate reads both, so the two frames are one shape.
      expect(frame[0] / frame[1]).toBeCloseTo(normalFrame[0] / normalFrame[1], 6);
      expect(normalFrame[0]).toBeLessThan(frame[0]);
    }
  });

  it('is in the lock only through what it wears: nothing is downloaded from the generator', () => {
    for (const source of lock.sources) {
      for (const file of source.files) {
        expect(file.url, source.id).not.toMatch(/dgreenheck|ez-tree/i);
      }
      expect(source.licencePage, source.id).not.toMatch(/dgreenheck|ez-tree/i);
    }
  });
});

describe('the road signs’ atlas — #3279', () => {
  const row = (manifest.entries.find(
    (each) => each.path === `${OUTPUT_DIRECTORY}/${REALISTIC_SIGN_ATLAS}`,
  ) ?? {}) as Readonly<Record<string, string | undefined>>;

  it('records, as its input, the digest of the pixels the drawing script draws TODAY', () => {
    // The bicycle maps' check, for the atlas: a drawing changed without the
    // atlas being made again is red here; its KTX2 bytes are `--check`'s.
    expect(row['inputsha256']).toBe(signAtlasDigest(drawSignAtlas()));
    expect(row['input']).toBe(`${PIPELINE_DIRECTORY}${SIGN_ATLAS_SCRIPT}`);
    expect(row['script']).toBe(`${PIPELINE_DIRECTORY}${SIGN_ATLAS_SCRIPT}`);
    expect(row['tool']).toBe(DRAWN_TOOL);
    expect(row['read']).toBe(SIGNS_DRAWN_ON);
    expect(row['licence']).toBe('CC0-1.0');
    expect(row['modified']).toContain(KTX2_SCRIPT_PATH);
    expect(row['modified']).toContain(PINNED_KTX);
    // …and that nothing was fetched, traced or copied (ADR 0009, D-4).
    expect(row['source']).toContain('Nothing was downloaded');
    expect(row['source']).toContain('no national sign design was copied');
  });

  it('commits the atlas at 512 px, ETC1S with alpha and sRGB, with its whole mipmap chain', () => {
    const facts = fileKtx2Facts(join(REPOSITORY, OUTPUT_DIRECTORY, REALISTIC_SIGN_ATLAS));
    expect(SIGN_ATLAS_PIXELS).toBeLessThanOrEqual(512);
    expect(facts).toMatchObject({
      width: SIGN_ATLAS_PIXELS,
      height: SIGN_ATLAS_PIXELS,
      scheme: 'etc1s',
      alpha: true,
      transfer: 'srgb',
      levels: Math.log2(SIGN_ATLAS_PIXELS) + 1,
    });
  });

  it('is in no source and no lock: nothing was downloaded for it', () => {
    const output = OUTPUTS.find((each) => each.file === REALISTIC_SIGN_ATLAS);
    expect(output?.recipe.how).toBe('signs');
    expect(SOURCES.map((source) => source.id)).not.toContain(output?.from);
    expect(lock.sources.map((source) => source.id)).not.toContain(output?.from);
  });
});

describe('the bare broadleaves’ picture — #4860', () => {
  const row = (manifest.entries.find(
    (each) => each.path === `${OUTPUT_DIRECTORY}/${REALISTIC_BARE_TREES}`,
  ) ?? {}) as Readonly<Record<string, string | undefined>>;

  it('records its rows’ digests as its input, and that nothing was fetched for it', () => {
    // `draw-bare-trees.test.ts` holds each row's digest to what it draws today.
    expect(row['inputsha256']).toBe(bareTreesDigest());
    expect(row['input']).toBe(`${PIPELINE_DIRECTORY}${BARE_TREES_SCRIPT}`);
    expect(row['script']).toBe(`${PIPELINE_DIRECTORY}${BARE_TREES_SCRIPT}`);
    expect(row['read']).toBe(BARE_TREES_DRAWN_ON);
    expect(row['licence']).toBe('CC0-1.0');
    expect(row['tool']).toContain(PINNED_EZ_TREE);
    expect(row['tool']).toContain(PINNED_KTX);
    expect(row['source']).toContain('nothing was downloaded');
  });

  it('commits it at a row a species and a cell a view, ETC1S with alpha, with its whole mipmap chain', () => {
    const { views, rows, cellPixels } = BARE_ATLAS;
    expect(fileKtx2Facts(join(REPOSITORY, OUTPUT_DIRECTORY, REALISTIC_BARE_TREES))).toMatchObject({
      width: views * cellPixels,
      height: rows * cellPixels,
      scheme: 'etc1s',
      alpha: true,
      transfer: 'srgb',
      levels: Math.floor(Math.log2(rows * cellPixels)) + 1,
    });
  });
});

describe('the game’s wordmark — #966', () => {
  const row = (manifest.entries.find(
    (each) => each.path === `${OUTPUT_DIRECTORY}/${REALISTIC_WORDMARK}`,
  ) ?? {}) as Readonly<Record<string, string | undefined>>;

  it('records the owner’s committed artwork as its input, under the owner’s licence', () => {
    const source = createHash('sha256')
      .update(readFileSync(join(REPOSITORY, WORDMARK_SOURCE)))
      .digest('hex');
    expect(row['input']).toBe(WORDMARK_SOURCE);
    expect(row['inputsha256']).toBe(source);
    expect(row['script']).toBe(WORDMARK_SCRIPT);
    expect(row['tool']).toBe(WORDMARK_TOOL);
    expect(row['licence']).toBe('CC-BY-4.0');
    expect(row['creator']).toBe(WORDMARK_CREATOR);
    expect(row['source']).toContain('Google Gemini');
    expect(row['modified']).toContain(KTX2_SCRIPT_PATH);
    expect(row['modified']).toContain(PINNED_KTX);
  });

  it('commits the texture the brand tool makes, ETC1S with alpha and sRGB, with its whole mipmap chain', () => {
    const facts = fileKtx2Facts(join(REPOSITORY, OUTPUT_DIRECTORY, REALISTIC_WORDMARK));
    expect(facts).toMatchObject({
      width: WORDMARK_WIDTH,
      height: WORDMARK_HEIGHT,
      scheme: 'etc1s',
      alpha: true,
      transfer: 'srgb',
      levels: Math.log2(Math.max(WORDMARK_WIDTH, WORDMARK_HEIGHT)) + 1,
    });
  });

  it('is in no source and no lock: nothing was downloaded for it', () => {
    const output = OUTPUTS.find((each) => each.file === REALISTIC_WORDMARK);
    expect(output?.recipe.how).toBe('wordmark');
    expect(SOURCES.map((source) => source.id)).not.toContain(output?.from);
    expect(lock.sources.map((source) => source.id)).not.toContain(output?.from);
  });
});

describe('the input lock', () => {
  it('records every source the pipeline reads, and nothing else', () => {
    expect(lock.sources.map((source) => source.id).sort()).toEqual(
      SOURCES.map((source) => source.id).sort(),
    );
  });

  it('records, for every file, where it came from and a digest of it', () => {
    for (const source of lock.sources) {
      expect(source.files.length, source.id).toBeGreaterThan(0);
      expect(source.read, source.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(source.authors, source.id).not.toBe('');
      for (const file of source.files) {
        expect(file.sha256, `${source.id}/${file.path}`).toMatch(/^[0-9a-f]{64}$/);
        expect(new URL(file.url).protocol, file.url).toBe('https:');
        expect(file.bytes).toBeGreaterThan(0);
      }
    }
  });

  it('records the licence each source’s own page stated, and only the two D-4 admits', () => {
    for (const source of lock.sources) {
      const wanted = SOURCES.find((each) => each.id === source.id);
      expect(source.evidence, source.id).toBe(wanted?.licencePhrase);
      expect(source.licencePage, source.id).toBe(wanted?.licencePage);
      expect(['CC0-1.0', 'CC-BY-4.0']).toContain(source.licence);
    }
  });

  it('records, for every ambientCG asset, how its page said it was made, and pins its archive whole — #1274', () => {
    const fromAmbientCg = SOURCES.filter((source) => source.origin.from === 'ambientcg');
    // Non-vacuity: #1274 took at least one.
    expect(fromAmbientCg.length).toBeGreaterThan(0);
    for (const wanted of fromAmbientCg) {
      const source = lock.sources.find((each) => each.id === wanted.id);
      // What `fetch-assets.ts` wrote when it read the page: a lock entry made
      // without `ambientCgVerdict` has no technique, and one made from an
      // "approximated" asset names a technique the list does not keep.
      expect(source?.technique?.split(', ') ?? [], wanted.id).not.toEqual([]);
      for (const technique of source?.technique?.split(', ') ?? []) {
        expect(AMBIENTCG_TECHNIQUES_KEPT, `${wanted.id}: ${technique}`).toContain(technique);
      }
      // The archive itself, then each file taken out of it and nothing else.
      const archive = ambientCgArchive(wanted);
      expect(
        source?.files.map((file) => ({ path: file.path, url: file.url })),
        wanted.id,
      ).toEqual([
        { path: archive.name, url: archive.url },
        ...archive.members.map((member) => ({
          path: member.path,
          url: `${archive.url}#${member.path}`,
        })),
      ]);
      // And every file its outputs are made from is one of those members.
      for (const output of OUTPUTS.filter((each) => each.from === wanted.id)) {
        // #1548: a Blender step's input, or — for the mapped towns' maps, which
        // are encoded as they came — the encoder's own.
        const read =
          output.recipe.how === 'blender'
            ? output.recipe.args[0]
            : output.recipe.how === 'ktx2'
              ? output.recipe.file
              : undefined;
        expect(
          archive.members.map((member) => member.path),
          output.file,
        ).toContain(read);
        // Its row says where it is from and how that page said it was made.
        const entry = manifest.entries.find(
          (each) => each.path === `${OUTPUT_DIRECTORY}/${output.file}`,
        );
        expect(entry?.source, output.file).toContain(
          `ambientCG, ${wanted.id} by ambientCG (its own page: made by ${source?.technique ?? ''})`,
        );
        expect(entry?.licence, output.file).toBe('CC0-1.0');
      }
    }
  });
});

describe('the grown species’ maps — #3322', () => {
  const rowOf = (file: string): Readonly<Record<string, string | undefined>> =>
    (manifest.entries.find((each) => each.path === `${OUTPUT_DIRECTORY}/${file}`) ??
      {}) as Readonly<Record<string, string | undefined>>;

  it('is the leaf atlas’s two maps and four barks’ two each', () => {
    expect(GROWN_MAP_OUTPUTS).toHaveLength(2 + 2 * GROWN_BARK_NAMES.length);
    expect(GROWN_MAP_OUTPUTS.map((each) => grownMapFile(each.subject, each.map))).toEqual(
      grownMapFiles(),
    );
  });

  it.each(GROWN_MAP_OUTPUTS)(
    '$subject $map: records the digest of the pixels the drawing script draws TODAY',
    ({ subject, map }) => {
      // The bicycle maps' check, for these: a drawing changed without the map
      // being made again is red here; its KTX2 bytes are `--check`'s.
      const row = rowOf(grownMapFile(subject, map));
      expect(row['inputsha256']).toBe(GROWN_DIGESTS.get(grownMapFile(subject, map)));
      expect(row['inputsha256']).toMatch(/^[0-9a-f]{64}$/);
      expect(row['input']).toBe(`${PIPELINE_DIRECTORY}${GROWN_MAPS_SCRIPT}#${subject}-${map}`);
      expect(row['script']).toBe(`${PIPELINE_DIRECTORY}${GROWN_MAPS_SCRIPT}`);
      expect(row['tool']).toBe(DRAWN_TOOL);
      expect(row['read']).toBe(GROWN_MAPS_DRAWN_ON);
      expect(row['licence']).toBe('CC0-1.0');
      expect(row['modified']).toContain(KTX2_SCRIPT_PATH);
      expect(row['modified']).toContain(PINNED_KTX);
      // …and that nothing was fetched, traced or copied (ADR 0009, D-4).
      expect(row['source']).toContain('Nothing was downloaded');
    },
  );

  it('commits the leaf atlas at 1024 by 512 with its alpha, and its normal map at half that', () => {
    const { columns, rows, cellPixels, normalCellPixels } = GROWN_LEAF_ATLAS;
    expect(
      fileKtx2Facts(join(REPOSITORY, OUTPUT_DIRECTORY, REALISTIC_GROWN_LEAVES.colour)),
    ).toMatchObject({
      width: columns * cellPixels,
      height: rows * cellPixels,
      scheme: 'etc1s',
      alpha: true,
      transfer: 'srgb',
      levels: Math.log2(columns * cellPixels) + 1,
    });
    expect(
      fileKtx2Facts(join(REPOSITORY, OUTPUT_DIRECTORY, REALISTIC_GROWN_LEAVES.normal)),
    ).toMatchObject({
      width: columns * normalCellPixels,
      height: rows * normalCellPixels,
      scheme: 'uastc',
      transfer: 'linear',
      levels: Math.log2(columns * normalCellPixels) + 1,
    });
  });

  it.each(GROWN_BARK_NAMES)('commits %s’s bark at 256 px, colour and normal', (bark) => {
    const files = REALISTIC_GROWN_BARK[bark];
    expect(fileKtx2Facts(join(REPOSITORY, OUTPUT_DIRECTORY, files.colour))).toMatchObject({
      width: GROWN_BARK_PIXELS,
      height: GROWN_BARK_PIXELS,
      scheme: 'etc1s',
      alpha: false,
      transfer: 'srgb',
      levels: Math.log2(GROWN_BARK_PIXELS) + 1,
    });
    expect(fileKtx2Facts(join(REPOSITORY, OUTPUT_DIRECTORY, files.normal))).toMatchObject({
      width: GROWN_BARK_PIXELS,
      height: GROWN_BARK_PIXELS,
      scheme: 'uastc',
      transfer: 'linear',
      levels: Math.log2(GROWN_BARK_PIXELS) + 1,
    });
  });

  it('is in no source and no lock: nothing was downloaded for them', () => {
    const outputs = OUTPUTS.filter((each) => each.recipe.how === 'grown');
    expect(outputs).toHaveLength(GROWN_MAP_OUTPUTS.length);
    for (const output of outputs) {
      expect(SOURCES.map((source) => source.id)).not.toContain(output.from);
      expect(lock.sources.map((source) => source.id)).not.toContain(output.from);
    }
  });
});
