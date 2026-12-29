// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  alsoWritten,
  assetRecord,
  DELIVERY_CAR_SOURCE,
  FIELD_LIFE_SCRIPT,
  FIELD_LIFE_MODELLED_ON,
  MODELLED_FROM,
  sketchfabVerdict,
  AMBIENTCG_GROUND_TEXTURES,
  AMBIENTCG_PHRASE,
  AMBIENTCG_STRUCTURE_TEXTURES,
  AMBIENTCG_TECHNIQUES_KEPT,
  ambientCgArchive,
  ambientCgTechniques,
  archiveOf,
  DRAWN_FROM,
  GENERATED_BARK_MAPS,
  GENERATED_FROM,
  GENERATED_LEAF_MAPS,
  GENERATED_TREE_TEXTURES,
  GROUND_COVER_LEAVES,
  generatedInputDigest,
  generatedTreeMaps,
  POLY_HAVEN_TREE_MAPS,
  POLY_HAVEN_TREE_RESOLUTION,
  WORDMARK_FROM,
  EXPECTED_REPORTS,
  inputDigest,
  licenceVerdict,
  lockFault,
  encodingWords,
  ktxCreateArguments,
  OUTPUTS,
  PINNED_BLENDER,
  PINNED_KTX,
  PINNED_KTX_VERSION_LINE,
  polyHavenAuthors,
  polyHavenFiles,
  reportFaults,
  RIDER_BUILD_TARGETS,
  ROCK_SCANS,
  SHRUB_OCCLUSION_SHARE,
  SHRUB_SCANS,
  shrubCutOutFile,
  safeRelativePath,
  shippedFiles,
  ROCKETBOX_COMMIT,
  ROCKETBOX_FILES,
  SOURCES,
  sourcesDigest,
  systemAssetVerdict,
  STRUCTURE_TEXTURES,
  structureMapFiles,
  TEXTURE_SCRIPT,
  TOWN_STRUCTURE_TEXTURES,
  type AssetSource,
  type OutputSpec,
  type InputLock,
  type Ktx2Step,
} from './sources';
import { sameFiles } from './fetch-assets';
import { SHIPPED_CLIPS } from './rocketbox-people';
import {
  GENERATED_SPECIES,
  GENERATED_TREES,
  runNumbersDigest,
  speciesOf,
  type GeneratedSpecies,
} from './generated-trees';
import {
  REALISTIC_CHAIN_LINK,
  REALISTIC_GROUND_COVER_ATLAS,
  REALISTIC_GROWN_LEAVES,
  REALISTIC_HOUSE_ATLAS,
  REALISTIC_CYCLIST,
  REALISTIC_PEOPLE,
  REALISTIC_RIDER,
  REALISTIC_RIDER_FEMALE,
  REALISTIC_DELIVERY_CAR,
  REALISTIC_BICYCLE,
  REALISTIC_FIELD_LIFE,
  REALISTIC_DELIVERY_CAR_ATLAS,
  REALISTIC_DOWNTOWN_KIT,
  REALISTIC_DELIVERY_CAR_BODIES,
  REALISTIC_RIDER_PACK,
  REALISTIC_ROCKS,
  REALISTIC_SHRUBS,
  REALISTIC_STRUCTURE_SURFACES,
  TOWN_STRUCTURE_SURFACES,
} from '../../src/game/realistic-assets';
import { REALISTIC_TRIANGLES } from '../../src/game/realistic-budget';
import { GROWN_NORMAL_LEAN } from '../../src/game/grown-trees';
import { readPeopleFile } from '../../src/game/people-file';
import { readGlb } from '../../src/game/model-bytes-testing';
import { accessorValues } from '../../src/game/realistic-bytes-testing';
import { OBSTACLE_KINDS } from '../../src/game/delivery/obstacles';
import { FIELD_LIFE_NODES, FIELD_LIFE_SHAPE_TRIANGLES } from '../../src/game/field-life-shapes';

const polyHaven = SOURCES.find((source) => source.id === 'farm_field') as AssetSource;
const makeHuman = SOURCES.find((source) => source.id === 'makehuman') as AssetSource;

/** This directory: where every recipe's script is. */
const PIPELINE = dirname(fileURLToPath(import.meta.url));

describe('what the pipeline keeps — #430, ADR 0026 D-4', () => {
  it('keeps a source whose own page states its licence', () => {
    const page = `<script type="application/ld+json">{"copyrightNotice":"${polyHaven.licencePhrase}"}</script>`;
    expect(licenceVerdict(polyHaven, page)).toEqual({
      kept: true,
      licence: 'CC0-1.0',
      evidence: polyHaven.licencePhrase,
    });
  });

  it('refuses a source whose page does not say so — a label elsewhere is not a grant', () => {
    const verdict = licenceVerdict(
      polyHaven,
      '<meta name="keywords" content="free,cc0,creative commons">',
    );
    expect(verdict.kept).toBe(false);
  });

  it('refuses a page that also names a non-commercial, no-derivatives or share-alike licence', () => {
    for (const other of ['CC BY-NC 4.0', 'CC-BY-NC-SA-4.0', 'CC BY-ND 4.0', 'CC BY-SA 4.0']) {
      const verdict = licenceVerdict(polyHaven, `${polyHaven.licencePhrase} … this file: ${other}`);
      expect(verdict, other).toMatchObject({ kept: false });
    }
  });

  it('refuses Mixamo by host, whatever the page says', () => {
    const mixamo: AssetSource = {
      ...makeHuman,
      id: 'character',
      licencePage: 'https://www.mixamo.com/terms',
    };
    expect(licenceVerdict(mixamo, makeHuman.licencePhrase)).toMatchObject({ kept: false });
  });

  it('keeps only CC0 and CC-BY-4.0, the two ADR 0026 D-4 admits under apps/, and MIT for one library', () => {
    // #5034: ADR 0121 D-1 admits Microsoft's Rocketbox library, and nothing else, under MIT.
    for (const source of SOURCES) {
      expect(
        source.id === 'microsoft-rocketbox' ? ['MIT'] : ['CC0-1.0', 'CC-BY-4.0'],
        source.id,
      ).toContain(source.licence);
    }
  });

  it('reads from the hosts ADR 0026 names, and no other', () => {
    // A new host is a change to that ADR, not to this table — so a row from
    // anywhere else is a red test rather than a review note. ⚠️ Since #623
    // MakeHuman's own site is one of them: ADR 0026's 2026-09-28 amendment
    // records the owner's ruling that MakeHuman's CC0 system assets pack, from
    // the same author under the same grant, falls under D-4's MakeHuman row.
    // ⚠️ Since #1274 ambientCG is read too, and that is no new host: D-4's own
    // table has admitted it from the start, and nothing here had used it.
    // ⚠️ Since #1585 Sketchfab's public model records are read too, and that
    // is no new host either: D-4's "an individual model under CC-BY-4.0" row
    // admits a model wherever it is hosted, verified per asset.
    // ⚠️ #2540 read Kenney's own page, for its Car Kit: D-4 had admitted
    // Kenney from the start. ⚠️ Since #2847 the cars are GGBotNet's PSX Style
    // Cars, whose page is on its author's itch.io host, and that IS a new
    // source: ADR 0085 D-1 admits it, superseding ADR 0049 D-10 in part.
    // ⚠️ Since #3334 one Quaternius kit is read, on its own kit page: ADR 0099
    // D-1 admits a kit whose own page states CC0, and that page is the host.
    for (const source of SOURCES) {
      expect(new URL(source.licencePage).hostname, source.id).toMatch(
        /^(?:polyhaven\.com|ambientcg\.com|raw\.githubusercontent\.com|static\.makehumancommunity\.org|api\.sketchfab\.com|ggbot\.itch\.io|quaternius\.com)$/,
      );
    }
    // Every ambientCG asset is read through ambientCG's OWN origin, whose page
    // is held to `ambientCgVerdict`: one listed as plain URLs would be kept on
    // its licence sentence alone, however its page said it was made.
    const fromAmbientCg = SOURCES.filter(
      (source) => new URL(source.licencePage).hostname === 'ambientcg.com',
    );
    // The ground's rock (#1274), and since #1283 the generated trees' bark
    // and leaves — those of them that are ambientCG's: since #1294 the fir's
    // are Poly Haven's.
    const wornFrom = (from: 'ambientcg' | 'polyhaven'): string[] =>
      GENERATED_TREE_TEXTURES.filter((texture) => texture.from === from).map(
        (texture) => texture.id,
      );
    // And since #1535 a village's pavement.
    expect(fromAmbientCg.map((source) => source.id)).toEqual([
      // #4642: the ground cover's fallen leaves, a leaf atlas as D-4's row for ambientCG names.
      GROUND_COVER_LEAVES,
      ...AMBIENTCG_GROUND_TEXTURES.map((texture) => texture.id),
      ...AMBIENTCG_STRUCTURE_TEXTURES.map((texture) => texture.id),
      // #1548: the mapped towns' render, concrete and flat roof.
      ...TOWN_STRUCTURE_TEXTURES.map((texture) => texture.id),
      ...wornFrom('ambientcg'),
    ]);
    expect(wornFrom('ambientcg').length).toBeGreaterThan(0);
    // A Poly Haven asset a tree wears is read from Poly Haven's own page,
    // through Poly Haven's origin, as named maps and no geometry.
    expect(wornFrom('polyhaven')).toEqual(Object.keys(POLY_HAVEN_TREE_MAPS));
    for (const id of wornFrom('polyhaven')) {
      const source = SOURCES.find((each) => each.id === id);
      expect(source?.licencePage, id).toBe(`https://polyhaven.com/a/${id}`);
      expect(source?.origin, id).toMatchObject({ from: 'polyhaven', select: { type: 'maps' } });
    }
    for (const source of fromAmbientCg) expect(source.origin.from, source.id).toBe('ambientcg');
    expect(
      SOURCES.filter((source) => source.origin.from === 'ambientcg').map((source) => source.id),
    ).toEqual(fromAmbientCg.map((source) => source.id));
    // And only MakeHuman's own pack is read from MakeHuman's site.
    const fromMakeHumanSite = SOURCES.filter(
      (source) => new URL(source.licencePage).hostname === 'static.makehumancommunity.org',
    );
    expect(fromMakeHumanSite.map((source) => source.id)).toEqual(['makehuman-system-assets']);
  });

  it('pins MakeHuman to one commit and checks the mesh’s own CC0 header', () => {
    expect(makeHuman.origin.from).toBe('urls');
    if (makeHuman.origin.from !== 'urls') return;
    for (const file of makeHuman.origin.files) expect(file.url).toMatch(/\/[0-9a-f]{40}\//);
    expect(makeHuman.origin.files.find((file) => file.path === 'base.obj')?.mustContain).toMatch(
      /CC0/,
    );
  });
});

describe('Poly Haven’s answers', () => {
  const file = (name: string) => ({ url: `https://dl.polyhaven.org/${name}`, md5: 'm', size: 1 });

  it('takes a model and everything it includes', () => {
    const answer = {
      gltf: {
        '1k': {
          gltf: {
            ...file('tree_1k.gltf'),
            include: { 'textures/a.jpg': file('a.jpg'), 'tree.bin': file('tree.bin') },
          },
        },
      },
    };
    expect(
      polyHavenFiles('tree', { type: 'model', resolution: '1k' }, answer).map((each) => each.path),
    ).toEqual(['tree_1k.gltf', 'textures/a.jpg', 'tree.bin']);
  });

  it('takes a model’s named maps and none of its geometry — #1294', () => {
    const answer = {
      twig_diff: { '1k': { jpg: file('fir_twig_diff_1k.jpg'), png: file('fir_twig_diff_1k.png') } },
      twig_alpha: { '1k': { jpg: file('fir_twig_alpha_1k.jpg') } },
      gltf: { '1k': { gltf: { ...file('fir_1k.gltf'), include: { 'fir.bin': file('fir.bin') } } } },
    };
    const select = { type: 'maps', resolution: '1k', maps: ['twig_diff', 'twig_alpha'] } as const;
    expect(polyHavenFiles('fir', select, answer)).toEqual([
      {
        path: 'fir_twig_diff_1k.jpg',
        url: 'https://dl.polyhaven.org/fir_twig_diff_1k.jpg',
        md5: 'm',
        size: 1,
      },
      {
        path: 'fir_twig_alpha_1k.jpg',
        url: 'https://dl.polyhaven.org/fir_twig_alpha_1k.jpg',
        md5: 'm',
        size: 1,
      },
    ]);
    // A map the asset does not offer is a refusal: a model's glTF does not
    // include its alpha, and a sprig with no cut-out would be a green square.
    expect(() =>
      polyHavenFiles('fir', { ...select, maps: ['twig_diff', 'twig_mask'] }, answer),
    ).toThrow(/fir: Poly Haven offers no twig_mask\/1k\/jpg/);
  });

  it('takes a model, everything it includes AND its named maps — #1274', () => {
    const answer = {
      wire_opacity: { '1k': { jpg: file('fence_wire_opacity_1k.jpg') } },
      gltf: {
        '1k': {
          gltf: {
            ...file('fence_1k.gltf'),
            include: {
              'textures/wire_diff.jpg': file('wire_diff.jpg'),
              'fence.bin': file('f.bin'),
            },
          },
        },
      },
    };
    const select = { type: 'model', resolution: '1k', maps: ['wire_opacity'] } as const;
    expect(polyHavenFiles('fence', select, answer).map((each) => each.path)).toEqual([
      'fence_1k.gltf',
      'textures/wire_diff.jpg',
      'fence.bin',
      'fence_wire_opacity_1k.jpg',
    ]);
    // The glTF does not include the opacity, so a map the asset lacks is a
    // refusal, not a wire drawn as a solid sheet.
    expect(() => polyHavenFiles('fence', { ...select, maps: ['wire_mask'] }, answer)).toThrow(
      /fence: Poly Haven offers no wire_mask\/1k\/jpg/,
    );
    // And the chain-link source asks for its opacity, through the origin
    // every Poly Haven source is read by: its page, the MD5s and the lock.
    const fence = SOURCES.find((source) => source.id === 'modular_chainlink_fence');
    expect(fence?.origin).toEqual({
      from: 'polyhaven',
      select: { type: 'model', resolution: '1k', maps: ['wire_opacity'] },
    });
    expect(fence?.licence).toBe('CC0-1.0');
  });

  it('refuses rather than quietly downloading less than was asked for', () => {
    const answer = { Diffuse: { '1k': { jpg: file('d1.jpg') } } };
    expect(() =>
      polyHavenFiles(
        't',
        { type: 'texture', resolution: '1k', maps: ['Diffuse', 'nor_gl'] },
        answer,
      ),
    ).toThrow(/offers no nor_gl\/1k\/jpg/);
  });

  it('writes the authors with their roles, and refuses an asset that names none', () => {
    expect(
      polyHavenAuthors('t', { authors: { 'A Person': 'scanning', 'B Person': 'cleanup' } }),
    ).toBe('A Person (scanning); B Person (cleanup)');
    expect(() => polyHavenAuthors('t', { authors: {} })).toThrow(/names no author/);
    expect(() => polyHavenAuthors('t', {})).toThrow(/names no author/);
  });
});

describe('a path from a remote answer', () => {
  it('may name a file below the output directory', () => {
    expect(safeRelativePath('textures/tree_diff_1k.jpg')).toBe(true);
  });

  it('may not climb out of it, or start at the root', () => {
    for (const path of [
      '../escape.jpg',
      'textures/../../x',
      '/etc/passwd',
      '',
      'a//b',
      './a',
      'a\\b',
    ]) {
      expect(safeRelativePath(path), path).toBe(false);
    }
  });
});

describe('the input digest — ADR 0026 D-5', () => {
  const files = [
    { path: 'b.bin', sha256: 'bb' },
    { path: 'a.gltf', sha256: 'aa' },
  ];

  it('is the SHA-256 of the sorted `shasum` lines, so it can be reproduced by hand', () => {
    // `printf 'aa  a.gltf\nbb  b.bin\n' | shasum -a 256`
    expect(inputDigest(files)).toBe(
      'e61585d588afbe3d74f2197abc283ef018a76918a02074ac1e055e9e494f09b7',
    );
  });

  it('does not depend on the order an API listed the files in', () => {
    expect(inputDigest(files)).toBe(inputDigest([...files].reverse()));
  });

  it('moves when two files swap contents, because the path is in it', () => {
    const swapped = [
      { path: 'a.gltf', sha256: 'bb' },
      { path: 'b.bin', sha256: 'aa' },
    ];
    expect(inputDigest(swapped)).not.toBe(inputDigest(files));
  });
});

describe('the pipeline’s own table', () => {
  it('makes every shipped file from a source it names — or draws it, and says so (#624)', () => {
    const ids = new Set(SOURCES.map((source) => source.id));
    for (const output of OUTPUTS) {
      // #3279: the road signs' atlas is drawn here, from arithmetic.
      if (output.recipe.how === 'signs') {
        expect(output.from, output.file).toBe(DRAWN_FROM);
        continue;
      }
      // #4860: and the bare broadleaves' picture.
      if (output.recipe.how === 'bare-trees') {
        expect(output.from, output.file).toBe(DRAWN_FROM);
        continue;
      }
      // #3322: and so are the grown species' maps.
      if (output.recipe.how === 'grown') {
        expect(output.from, output.file).toBe(DRAWN_FROM);
        continue;
      }
      // #966: the wordmark is made from the owner's artwork, committed here.
      if (output.recipe.how === 'wordmark') {
        expect(output.from, output.file).toBe(WORDMARK_FROM);
        continue;
      }
      // #4387: a modelled file is this repository's own work, from no source.
      if (output.recipe.how === 'modelled') {
        expect(output.from, output.file).toBe(MODELLED_FROM);
        continue;
      }
      // #1283: a generated tree is this repository's own work, wearing two
      // ambientCG assets its SPECIES names — each of them a source in the table.
      if (output.recipe.how === 'generated') {
        expect(output.from, output.file).toBe(GENERATED_FROM);
        const recipe = output.recipe;
        const tree = GENERATED_TREES.find((each) => each.name === recipe.tree);
        if (tree === undefined) throw new Error(`${output.file}: no generated tree`);
        expect(ids, output.file).toContain(speciesOf(tree).bark.source);
        expect(ids, output.file).toContain(speciesOf(tree).sprig.source);
        continue;
      }
      expect(ids, output.file).toContain(output.from);
    }
    // Non-vacuity: every generated tree has a full and a middle level.
    expect(OUTPUTS.filter((output) => output.recipe.how === 'generated')).toHaveLength(
      GENERATED_TREES.length * 2,
    );
    expect(OUTPUTS.filter((output) => output.recipe.how === 'wordmark')).toHaveLength(1);
    // The field life, and #5037's road bike, whose run bakes its maps.
    expect(OUTPUTS.filter((output) => output.recipe.how === 'modelled')).toHaveLength(2);
    expect(OUTPUTS.filter((output) => output.recipe.how === 'signs')).toHaveLength(1);
    expect(OUTPUTS.filter((output) => output.recipe.how === 'bare-trees')).toHaveLength(1);
    // #3322: the leaf atlas's two maps and four barks' two each.
    expect(OUTPUTS.filter((output) => output.recipe.how === 'grown')).toHaveLength(10);
  });

  it('downloads nothing it does not use', () => {
    const used = new Set(
      OUTPUTS.flatMap((output) => [
        output.from,
        ...(output.recipe.how === 'blender' ? (output.recipe.alsoReads ?? []) : []),
      ]),
    );
    // #1283: what a generated tree wears, by its species.
    for (const tree of GENERATED_TREES) {
      used.add(speciesOf(tree).bark.source);
      used.add(speciesOf(tree).sprig.source);
    }
    for (const source of SOURCES) expect(used, source.id).toContain(source.id);
  });

  it('says in words what a derived file had done to it', () => {
    for (const output of OUTPUTS) {
      if (output.recipe.how !== 'verbatim') expect(output.modified, output.file).toBeTruthy();
    }
  });

  it('names each shipped file once', () => {
    const files = shippedFiles();
    expect(new Set(files).size).toBe(files.length);
  });
});

describe('re-locking dates only what moved — #475', () => {
  const a = { path: 'a.jpg', sha256: '1' };
  const b = { path: 'b.jpg', sha256: '2' };

  it('calls the same files in any order the same', () => {
    expect(sameFiles([a, b], [b, a])).toBe(true);
  });

  it('calls a changed byte, a lost file or an added one different', () => {
    expect(sameFiles([a, b], [a, { ...b, sha256: '3' }])).toBe(false);
    expect(sameFiles([a, b], [a])).toBe(false);
    expect(sameFiles([a], [a, b])).toBe(false);
    expect(sameFiles([a, b], [a, { ...b, path: 'c.jpg' }])).toBe(false);
  });
});

describe('the structures’ surfaces — #475, ADR 0026 D-12 layer 3', () => {
  it('takes each from Poly Haven under CC0, colour and normal map at 1K', () => {
    for (const texture of STRUCTURE_TEXTURES) {
      const source = SOURCES.find((each) => each.id === texture.id);
      expect(source?.licence, texture.id).toBe('CC0-1.0');
      expect(source?.origin, texture.id).toEqual({
        from: 'polyhaven',
        select: { type: 'texture', resolution: '1k', maps: ['Diffuse', 'nor_gl'] },
      });
    }
  });

  it('makes two files from each, downsized by the committed texture script', () => {
    for (const texture of STRUCTURE_TEXTURES) {
      const made = OUTPUTS.filter((output) => output.from === texture.id);
      expect(made.map((output) => output.file).sort(), texture.id).toEqual(
        [structureMapFiles(texture.id).colour, structureMapFiles(texture.id).normal].sort(),
      );
      for (const output of made) {
        expect(output.recipe, output.file).toMatchObject({
          how: 'blender',
          script: TEXTURE_SCRIPT,
        });
        // The colour map is read as colour and the normal map as data, never the other way.
        const args = output.recipe.how === 'blender' ? output.recipe.args : [];
        expect(args[2], output.file).toBe(output.file.includes('_nor_gl_') ? 'data' : 'colour');
        expect(args[0], output.file).toBe(
          output.file.includes('_nor_gl_') ? `${texture.id}_nor_gl_1k.jpg` : texture.colourFile,
        );
      }
    }
  });
});

describe('the mapped towns’ surfaces — #1548', () => {
  it('takes one ambientCG CC0 material for each of the three, colour and normal map at 1K', () => {
    expect(TOWN_STRUCTURE_TEXTURES.map((texture) => texture.surface)).toEqual([
      ...TOWN_STRUCTURE_SURFACES,
    ]);
    for (const texture of TOWN_STRUCTURE_TEXTURES) {
      const source = SOURCES.find((each) => each.id === texture.id);
      expect(source?.licence, texture.id).toBe('CC0-1.0');
      expect(source?.licencePage, texture.id).toBe(`https://ambientcg.com/view?id=${texture.id}`);
      expect(source?.origin, texture.id).toEqual({
        from: 'ambientcg',
        attribute: '1K-JPG',
        maps: ['Color', 'NormalGL'],
      });
    }
  });

  it('makes exactly the two files the renderer loads, ambientCG’s 1K maps encoded with no step between', () => {
    for (const texture of TOWN_STRUCTURE_TEXTURES) {
      const maps = REALISTIC_STRUCTURE_SURFACES[texture.surface];
      const made = OUTPUTS.filter((output) => output.from === texture.id);
      expect(made.map((output) => output.file).sort(), texture.id).toEqual(
        [maps.colour, maps.normal].sort(),
      );
      for (const output of made) {
        const normal = output.file === maps.normal;
        // No Blender, no downsizing: the upstream JPEG straight into the
        // encoder — and the colour map as colour, the normal map as a normal
        // map, never the other way.
        expect(output.recipe, output.file).toEqual({
          how: 'ktx2',
          file: `${texture.id}_1K-JPG_${normal ? 'NormalGL' : 'Color'}.jpg`,
          ktx2: { encoding: normal ? 'normal' : 'colour', origin: 'bottom-left' },
        });
      }
    }
  });
});

describe('the KTX2 step — #618, ADR 0026 D-8', () => {
  const colour: Ktx2Step = { encoding: 'colour', origin: 'bottom-left' };

  it('encodes a colour map as ETC1S in sRGB, a normal map as UASTC assigned linear', () => {
    const colourArgs = ktxCreateArguments(colour, 'in.jpg', 'out.ktx2');
    expect(colourArgs).toEqual(expect.arrayContaining(['--encode', 'basis-lz', 'R8G8B8_SRGB']));
    const normal = ktxCreateArguments({ encoding: 'normal', origin: 'top-left' }, 'in.jpg', 'o');
    expect(normal).toEqual(
      expect.arrayContaining(['--encode', 'uastc', 'R8G8B8_UNORM', '--assign-tf', 'linear']),
    );
    expect(normal).not.toContain('--normal-mode');
    const alpha = ktxCreateArguments({ encoding: 'colour-alpha', origin: 'top-left' }, 'i', 'o');
    expect(alpha).toContain('R8G8B8A8_SRGB');
    // #624: a data map — the bicycle's roughness — is encoded as a normal map
    // is, linear, and never as sRGB colour, which would bend every value.
    const data = ktxCreateArguments({ encoding: 'data', origin: 'top-left' }, 'in.png', 'o');
    expect(data).toEqual(normal.map((arg) => (arg === 'in.jpg' ? 'in.png' : arg)));
    expect(data).not.toContain('R8G8B8_SRGB');
  });

  it('asks for the full mipmap chain, one thread and no silent colour conversion, every time', () => {
    for (const encoding of ['colour', 'colour-alpha', 'normal', 'data'] as const) {
      const args = ktxCreateArguments({ encoding, origin: 'top-left' }, 'in', 'out');
      expect(args[0]).toBe('create');
      expect(args).toEqual(
        expect.arrayContaining([
          '--generate-mipmap',
          '--threads',
          '1',
          '--fail-on-color-conversions',
        ]),
      );
      expect(args.slice(-2)).toEqual(['in', 'out']);
    }
  });

  it('reverses the rows of exactly the pictures TextureLoader used to flip', () => {
    expect(ktxCreateArguments(colour, 'i', 'o')).toEqual(
      expect.arrayContaining(['--convert-texcoord-origin', 'bottom-left']),
    );
    expect(ktxCreateArguments({ ...colour, origin: 'top-left' }, 'i', 'o')).not.toContain(
      '--convert-texcoord-origin',
    );
    // Every standalone texture was a TextureLoader picture, so every one is
    // flipped; a GLB's own maps never are (`encode-ktx2.ts` §`pinnedImageEncoder`).
    for (const output of OUTPUTS) {
      const recipe = output.recipe;
      // #1274: but the chain-link's wire, read at its GLB's own texture
      // coordinates, which `GLTFLoader` never flips — the rider's case.
      if (recipe.how === 'ktx2') {
        expect(recipe.ktx2.origin, output.file).toBe(
          output.file === REALISTIC_CHAIN_LINK.wire ? 'top-left' : 'bottom-left',
        );
      }
      // #5037: the road bike's maps are read at its GLB's own coordinates, which are not flipped.
      if (recipe.how === 'modelled') {
        for (const map of recipe.alsoWrites ?? []) {
          expect(map.ktx2.origin, map.file).toBe('top-left');
          expect(map.ktx2.encoding, map.file).toBe(
            map.file.includes('_normal_')
              ? 'normal'
              : map.file.includes('_orm_')
                ? 'data'
                : 'colour',
          );
        }
      }
      // #3279: nor is the signs' atlas, whose cells the shader reads by row from the top.
      if (recipe.how === 'signs') expect(recipe.ktx2.origin, output.file).toBe('top-left');
      // #4860: and the bare broadleaves', a species a row from the top.
      if (recipe.how === 'bare-trees') expect(recipe.ktx2.origin, output.file).toBe('top-left');
      // #3322: and the grown species' maps, read from the top row by cell.
      if (recipe.how === 'grown') expect(recipe.ktx2.origin, output.file).toBe('top-left');
      if (recipe.how === 'blender') {
        // #1585: the house models' atlas is read at their GLBs' own texture
        // coordinates, which `GLTFLoader` never flips, and Blender writes it
        // top row first as those coordinates read it — the rider's case.
        if (recipe.ktx2 !== undefined) {
          expect(recipe.ktx2.origin, output.file).toBe(
            output.file === REALISTIC_HOUSE_ATLAS ? 'top-left' : 'bottom-left',
          );
        }
        // #623: the rider's maps are read at the body's own glTF texture
        // coordinates, which `GLTFLoader` never flips, and `process_rider.py`
        // writes them top row first as those coordinates read them.
        // The scenery cyclist's atlas likewise, at their GLB's own coordinates, and
        // since #2847 the cars' atlas, at the cars' GLB's; since #3334 the
        // downtown kit's, at its pieces' GLB's.
        const glTF =
          output.file === REALISTIC_RIDER ||
          output.file === REALISTIC_CYCLIST.model ||
          // #5034: and the people's pictures, which the shader reads from the top.
          output.file === REALISTIC_PEOPLE.people ||
          output.file === REALISTIC_DELIVERY_CAR ||
          output.file === REALISTIC_DOWNTOWN_KIT.model;
        for (const also of recipe.alsoWrites ?? []) {
          // #2485: the pack's vertex-animation texture is no picture, and no encoder touches it.
          if (also.ktx2 === undefined) {
            expect(also.file, output.file).toBe(REALISTIC_RIDER_PACK.vat);
            continue;
          }
          expect(also.ktx2.origin, also.file).toBe(glTF ? 'top-left' : 'bottom-left');
        }
      }
    }
  });

  it('ships every texture as KTX2 and the sky as the upstream HDR, nothing else verbatim', () => {
    const verbatim = OUTPUTS.filter((output) => output.recipe.how === 'verbatim');
    expect(verbatim.map((output) => output.file)).toEqual(['farm_field_2k.hdr']);
    // #2485: the pack's vertex-animation texture is numbers no encoder may
    // round, and since #5034 the people's file is the renderer's own tables.
    // Nothing else is neither a model, the sky nor a picture.
    const tables = [REALISTIC_PEOPLE.people, REALISTIC_RIDER_PACK.vat];
    expect(
      shippedFiles()
        .filter((file) => !/\.(?:glb|hdr|ktx2)$/.test(file))
        .sort(),
    ).toEqual(tables);
    const pictures = shippedFiles().filter(
      (file) => !/\.(?:glb|hdr)$/.test(file) && !tables.some((table) => table === file),
    );
    expect(pictures.length).toBeGreaterThanOrEqual(22);
    for (const file of pictures) expect(file).toMatch(/\.ktx2$/);
    // A colour map is colour, a normal map is normal, never the other way.
    for (const output of OUTPUTS) {
      const recipe = output.recipe;
      // A generated tree's own file is a GLB; its strips are held below.
      const step =
        recipe.how === 'verbatim' || recipe.how === 'generated' || recipe.how === 'modelled'
          ? undefined
          : recipe.ktx2;
      if (step === undefined) continue;
      // #624: a roughness map is data — linear, never sRGB colour.
      // #966: the wordmark is a cut-out over its board, so it keeps its alpha.
      // #1274: the chain-link's wire opacity is data too, a number a texel.
      expect(step.encoding, output.file).toBe(
        // #3279: the signs' atlas is cut out by its alpha.
        // #3322: and so is the grown species' leaf atlas.
        // #4642: and the ground cover's atlas, every tile of it.
        recipe.how === 'wordmark' ||
          recipe.how === 'signs' ||
          // #4860: and a bare tree is as opaque as it is wood.
          recipe.how === 'bare-trees' ||
          output.file === REALISTIC_GROUND_COVER_ATLAS ||
          output.file === REALISTIC_GROWN_LEAVES.colour
          ? 'colour-alpha'
          : output.file.includes('_nor_gl_')
            ? 'normal'
            : output.file.includes('_rough_') || output.file.includes('_opacity_')
              ? 'data'
              : 'colour',
      );
    }
  });

  it('pins one KTX-Software release', () => {
    expect(PINNED_KTX).toBe('KTX-Software v4.4.2');
    expect(PINNED_KTX_VERSION_LINE).toBe('ktx version: v4.4.2');
    expect(encodingWords(colour)).toContain(PINNED_KTX);
  });
});

describe('MakeHuman’s CC0 system assets — #623, ADR 0026’s 2026-09-28 amendment', () => {
  const row = (type: string, name: string, author: string, licence: string): string =>
    `<tr>\n<td>${type}</td>\n<td><a href="#x"><img alt="${name}.png"></a></td>\n<td>${name}</td>\n<td>${author}</td>\n<td><a href="http://www.makehumancommunity.org">asset repo</a></td>\n<td>${licence}</td>\n</tr>`;
  const page = (...rows: string[]): string => `<table>${rows.join('')}</table>`;
  const skin = { type: 'skins', name: 'young_caucasian_male' };

  it('keeps an asset whose OWN row names MakeHuman’s own author and CC0', () => {
    expect(
      systemAssetVerdict(
        page(row('skins', 'young_caucasian_male', 'makehuman_system', 'CC0')),
        skin,
      ),
    ).toMatchObject({ kept: true, licence: 'CC0-1.0' });
  });

  it('refuses a community author, whatever the licence — the ruling’s premise is the same author', () => {
    expect(
      systemAssetVerdict(page(row('skins', 'young_caucasian_male', 'Mindfront', 'CC0')), skin),
    ).toMatchObject({ kept: false });
  });

  it('refuses any licence but CC0 on the asset’s own row', () => {
    for (const licence of ['CC-BY', 'AGPL', 'CC-BY-NC', '']) {
      expect(
        systemAssetVerdict(
          page(row('skins', 'young_caucasian_male', 'makehuman_system', licence)),
          skin,
        ),
        licence,
      ).toMatchObject({ kept: false });
    }
  });

  it('never lets another asset’s CC0 row vouch for this one', () => {
    // A page on which the NEXT skin is CC0 and this one is not listed at all.
    expect(
      systemAssetVerdict(
        page(row('skins', 'young_caucasian_male2', 'makehuman_system', 'CC0')),
        skin,
      ),
    ).toMatchObject({ kept: false });
    // Nor an eyebrow of the same name under another type.
    expect(
      systemAssetVerdict(
        page(row('eyebrows', 'young_caucasian_male', 'makehuman_system', 'CC0')),
        skin,
      ),
    ).toMatchObject({ kept: false });
  });

  it('takes its files out of the pack’s one archive, each naming its asset, the text ones checked for the CC0 header', () => {
    const system = SOURCES.find((source) => source.id === 'makehuman-system-assets');
    expect(system?.origin.from).toBe('archive');
    if (system?.origin.from !== 'archive') return;
    expect(new URL(system.origin.url).hostname).toBe('files.makehumancommunity.org');
    expect(system.licence).toBe('CC0-1.0');
    for (const member of system.origin.members) {
      expect(safeRelativePath(member.path), member.path).toBe(true);
      expect(
        member.path.startsWith(`${member.asset.type}/${member.asset.name}/`),
        member.path,
      ).toBe(true);
      if (!/\.png$/.test(member.path)) expect(member.mustContain, member.path).toMatch(/CC0/);
    }
  });

  it('fetches every build target from the pinned MakeHuman commit, checking each one’s CC0 header', () => {
    if (makeHuman.origin.from !== 'urls') throw new Error('MakeHuman is fetched by URL');
    const targets = makeHuman.origin.files.filter((file) => file.path.startsWith('targets/'));
    expect(targets.map((file) => file.path.slice('targets/'.length))).toEqual(RIDER_BUILD_TARGETS);
    for (const file of targets) {
      // #2839's second round: a target with a directory of its own (the
      // female figure's breast and shape targets) is fetched from that
      // directory, and a bare name from the macro targets', at the same commit.
      const name = file.path.slice('targets/'.length);
      const directory = name.includes('/') ? '' : 'macrodetails/';
      expect(file.url).toMatch(/\/[0-9a-f]{40}\/makehuman\/data\/targets\//);
      expect(file.url.endsWith(`/makehuman/data/targets/${directory}${name}`), file.url).toBe(true);
      expect(file.mustContain).toMatch(/CC0/);
    }
  });
});

describe('the digest of a run that reads two sources — #623', () => {
  const one = { id: 'a', files: [{ path: 'x', sha256: '1' }] };
  const two = { id: 'b', files: [{ path: 'y', sha256: '2' }] };

  it('is the input digest over both, each path under its source’s id', () => {
    expect(sourcesDigest([one, two])).toBe(
      inputDigest([
        { path: 'a/x', sha256: '1' },
        { path: 'b/y', sha256: '2' },
      ]),
    );
  });

  it('moves when a file moves from one source to the other', () => {
    expect(sourcesDigest([one, two])).not.toBe(
      sourcesDigest([
        { id: 'a', files: [] },
        { id: 'b', files: [...two.files, { path: 'x', sha256: '1' }] },
      ]),
    );
  });
});

describe('more shrubs and rocks, found and then improved — #4669', () => {
  const lock = JSON.parse(readFileSync(join(PIPELINE, 'inputs.lock.json'), 'utf8')) as {
    sources: {
      id: string;
      licence?: string;
      evidence?: string;
      authors?: string;
      files?: { path: string }[];
    }[];
  };
  const outputOf = (file: string) => OUTPUTS.find((output) => output.file === file);

  it('takes each from Poly Haven as a 1K model, and pins it in the lock as CC0 with its authors', () => {
    const ids = [...new Set([...SHRUB_SCANS, ...ROCK_SCANS].map((scan) => scan.id))];
    expect(ids.sort()).toEqual([
      'didelta_spinosa',
      'fern_02',
      'othonna_cerarioides',
      'rock_moss_set_01',
      'rock_moss_set_02',
    ]);
    const shrubs = new Set(SHRUB_SCANS.map((scan) => scan.id));
    for (const id of ids) {
      const source = SOURCES.find((each) => each.id === id);
      expect(source?.licencePage, id).toBe(`https://polyhaven.com/a/${id}`);
      expect(source?.licence, id).toBe('CC0-1.0');
      // A shrub's scan also brings the opacity map its glTF leaves out.
      expect(source?.origin, id).toEqual({
        from: 'polyhaven',
        select: shrubs.has(id)
          ? { type: 'model', resolution: '1k', maps: ['Alpha'] }
          : { type: 'model', resolution: '1k' },
      });
      // One source a scan, though two shrubs are objects of one.
      expect(
        SOURCES.filter((each) => each.id === id),
        id,
      ).toHaveLength(1);
      const pinned = lock.sources.find((each) => each.id === id);
      expect(
        (pinned?.files ?? []).some((file) => file.path === shrubCutOutFile(id)),
        id,
      ).toBe(shrubs.has(id));
      expect(pinned?.licence, id).toBe('CC0-1.0');
      expect(pinned?.evidence, id).toContain('CC0');
      expect((pinned?.authors ?? '').length, id).toBeGreaterThan(3);
    }
  });

  it('makes one file of each shrub with the tree script, inside the shrub’s class, by how its foliage is cut', () => {
    expect(SHRUB_SCANS.map((scan) => scan.foliage).sort()).toEqual([
      'all',
      'auto',
      'auto',
      'solid',
    ]);
    expect(SHRUB_OCCLUSION_SHARE).toBe(0.5);
    for (const scan of SHRUB_SCANS) {
      const output = outputOf(`${scan.object}.glb`);
      expect(output?.from, scan.object).toBe(scan.id);
      // Half its baked occlusion, its own opacity map, and its normals rounded.
      expect(output?.recipe, scan.object).toEqual({
        how: 'blender',
        script: 'blender/process_tree.py',
        args: [
          scan.object,
          String(scan.triangles),
          'none',
          scan.foliage,
          'maps',
          '0.5',
          `${scan.id}_alpha_1k.jpg`,
          'rounded',
        ],
        images: 'ktx2',
      });
      expect(output?.modified, scan.object).toContain(
        'ambient occlusion baked into a vertex colour and 0.5 of it kept',
      );
      expect(output?.modified, scan.object).toContain(
        `its leaves cut out by the scan's own opacity map (${scan.id}_alpha_1k.jpg)`,
      );
      expect(output?.modified, scan.object).toContain(
        "its normals rounded to the plant's own shape",
      );
      expect(scan.triangles, scan.object).toBeLessThanOrEqual(REALISTIC_TRIANGLES.shrub);
      // What was done to it, in words: the object kept and how it was cut down.
      expect(output?.modified, scan.object).toContain(`one object of the pack (${scan.object})`);
      expect(output?.modified, scan.object).toContain(
        scan.foliage === 'solid'
          ? `welded and collapse-decimated to about ${String(scan.triangles)} triangles`
          : 'foliage thinned by whole cards and each survivor grown',
      );
      expect((output?.modified ?? '').includes('its wood collapse-decimated'), scan.object).toBe(
        scan.foliage === 'auto',
      );
      expect(output?.modified, scan.object).toContain('ambient occlusion baked');
    }
    // The script reads the mode it is handed, and refuses one it does not know.
    const script = readFileSync(join(PIPELINE, 'blender/process_tree.py'), 'utf8');
    expect(script).toContain('SOLID = args[6] == "solid"');
    expect(script).toContain('if args[6] not in ("auto", "all", "solid"):');
    // And the three it is handed after the maps: each optional, each refused if malformed.
    expect(script).toContain('AO_SHARE = float(args[8]) if len(args) >= 9 else 1.0');
    expect(script).toContain('if not 0.0 < AO_SHARE <= 1.0:');
    expect(script).toContain(
      'CUT_OUT = os.path.join(os.path.dirname(IN_GLTF), args[9]) if len(args) >= 10 else None',
    );
    expect(script).toContain('ROUNDED = len(args) >= 11');
    expect(script).toContain('if ROUNDED and args[10] != "rounded":');
    // The cut-out is linked AFTER the bake: a card's corners are in what it cuts away.
    expect(script.indexOf('bpy.ops.object.bake(type="AO")')).toBeLessThan(
      script.indexOf('material.node_tree.links.new(node.outputs["Alpha"], shader.inputs["Alpha"])'),
    );
    // A rounded normal leans as far as a generated bush's card does, and no further.
    expect(script).toContain(
      `ROUND_LEAN_UP, ROUND_LEAN_DOWN = ${String(GROWN_NORMAL_LEAN.up)}, ${String(GROWN_NORMAL_LEAN.down)}`,
    );
    // CONTROL: the two shrubs that came before it are made as they were, to the letter.
    for (const object of ['shrub_02_a', 'shrub_02_c']) {
      const before = outputOf(`${object}.glb`);
      expect(before?.recipe).toMatchObject({ args: [object, '6000', 'none', 'all'] });
      expect(
        (before?.modified ?? '').startsWith(
          `one object of the pack (${object}); foliage thinned by whole cards and each survivor grown, textures downsized to 512 px and roughness maps dropped, ambient occlusion baked into a vertex colour; then its embedded maps encoded as KTX2`,
        ),
        object,
      ).toBe(true);
    }
  });

  /** What a committed shrub's file holds: its parts, and how its normals stand to its own axis. */
  const shrubFile = (file: string) => {
    const { json, binary } = readGlb(join(PIPELINE, '../../public/realistic', file));
    const document = json as { materials?: readonly { readonly alphaMode?: string }[] } & {
      meshes?: typeof json.meshes;
    };
    const primitives = (document.meshes ?? []).flatMap((mesh) => mesh.primitives);
    let lowest = Infinity;
    let highest = -Infinity;
    let away = 0;
    let offAxis = 0;
    for (const primitive of primitives) {
      const normals = accessorValues(json, binary, primitive.attributes['NORMAL'] ?? -1).values;
      const places = accessorValues(json, binary, primitive.attributes['POSITION'] ?? -1).values;
      // A plant stands on its origin, its axis the file's y.
      for (let at = 0; at < normals.length; at += 3) {
        const [x = 0, y = 0, z = 0] = normals.subarray(at, at + 3);
        const level = Math.hypot(x, z);
        lowest = Math.min(lowest, y / level);
        highest = Math.max(highest, y / level);
        const reach = Math.hypot(places[at] ?? 0, places[at + 2] ?? 0);
        if (reach < 1e-3) continue;
        offAxis += 1;
        const along = (x * (places[at] ?? 0) + z * (places[at + 2] ?? 0)) / (level * reach);
        if (along > 0.999) away += 1;
      }
    }
    return {
      parts: primitives.length,
      materials: (document.materials ?? []).map((material) => material.alphaMode ?? 'OPAQUE'),
      lowest,
      highest,
      away: away / offAxis,
    };
  };

  it('ships each shrub as ONE cut-out part, its normals away from its axis and no further off level than a generated bush’s', () => {
    for (const scan of SHRUB_SCANS) {
      const shrub = shrubFile(`${scan.object}.glb`);
      // One material where the scans had up to three: one draw call a shrub.
      expect(shrub.parts, scan.object).toBe(1);
      // Its colour map's alpha is read: the runtime cuts it out (`three-renderer.ts` §`foliage`).
      expect(shrub.materials, scan.object).toEqual(['BLEND']);
      expect(shrub.away, scan.object).toBeGreaterThan(0.999);
      // To a hundredth: Blender keeps a custom normal as two 16-bit angles.
      expect(shrub.lowest, scan.object).toBeGreaterThanOrEqual(-GROWN_NORMAL_LEAN.down - 0.01);
      expect(shrub.highest, scan.object).toBeLessThanOrEqual(GROWN_NORMAL_LEAN.up + 0.01);
    }
    // CONTROL: a shrub made before #4669 keeps the scan's own normals, and its glTF's whole cards.
    const before = shrubFile('shrub_02_a.glb');
    expect(before.materials).toEqual(['MASK']);
    expect(before.away).toBeLessThan(0.5);
    expect(before.highest).toBeGreaterThan(1);
  });

  it('makes one file of each rock with the rock script, lighter than the boulder, a group from several stones', () => {
    const script = readFileSync(join(PIPELINE, 'blender/process_rock.py'), 'utf8');
    const layout = /GROUP_LAYOUT = \(\n((?: {4}\(.*\),\n)+)\)/.exec(script)?.[1] ?? '';
    const placed = layout.trim().split('\n').length;
    for (const scan of ROCK_SCANS) {
      const output = outputOf(`${scan.file}.glb`);
      expect(output?.from, scan.file).toBe(scan.id);
      expect(output?.recipe, scan.file).toEqual({
        how: 'blender',
        script: 'blender/process_rock.py',
        args: [scan.objects.join('+'), String(scan.triangles)],
        images: 'ktx2',
      });
      expect(scan.triangles, scan.file).toBeLessThanOrEqual(2_400);
      expect(scan.triangles, scan.file).toBeLessThanOrEqual(REALISTIC_TRIANGLES.rock);
      expect(output?.modified, scan.file).toContain(scan.words);
      expect(output?.modified, scan.file).toContain('ambient occlusion baked');
      // Every stone after the first has a place the script gives it.
      expect(scan.objects.length - 1, scan.file).toBeLessThanOrEqual(placed);
      for (const object of scan.objects)
        expect(object.startsWith(`${scan.id}_`), object).toBe(true);
    }
    const groups = ROCK_SCANS.filter((scan) => scan.objects.length > 1);
    expect(groups.map((scan) => scan.file)).toEqual(['rock_stone_group']);
    expect(groups[0]?.objects).toHaveLength(5);
    expect(placed).toBe(4);
  });

  it('is what the game draws: every scan a shape the realistic world loads, and no other new one', () => {
    expect(REALISTIC_SHRUBS.map((model) => model.file)).toEqual([
      'shrub_02_a.glb',
      'shrub_02_c.glb',
      ...SHRUB_SCANS.map((scan) => `${scan.object}.glb`),
    ]);
    expect(REALISTIC_ROCKS.map((model) => model.file)).toEqual([
      'boulder_01.glb',
      ...ROCK_SCANS.map((scan) => `${scan.file}.glb`),
    ]);
    for (const model of [...REALISTIC_SHRUBS, ...REALISTIC_ROCKS]) {
      expect(`${model.name}.glb`).toBe(model.file);
      expect(shippedFiles(), model.file).toContain(model.file);
    }
  });
});

describe('what --check requires of a run’s report — #900 item 2', () => {
  it('names only outputs a Blender run makes, whose script writes the count', () => {
    const files = Object.keys(EXPECTED_REPORTS);
    // #2485: and the pack's rider, whose texture's shape is held too; #2495:
    // and the rider, whose eyes' cost is; and #2540's car, and since #2847
    // the three cars that replaced it; and the scenery cyclist (PR #2844), whose
    // hands a run must have found; and the people (#5034), whose makers' marks
    // a run must have painted out; #2839: and the female rider, held to
    // the rider's own figures; #3334: and the downtown kit, whose pieces and
    // their triangles a run must have made; #3286: and the field life's shapes;
    // #4642: and the ground cover's atlas, whose layout a run must have made;
    // #5037: and the road bike, whose levels a run must have cut to their ceilings.
    expect(files.sort()).toEqual(
      [
        REALISTIC_BICYCLE,
        REALISTIC_GROUND_COVER_ATLAS,
        REALISTIC_DELIVERY_CAR,
        REALISTIC_FIELD_LIFE,
        REALISTIC_DOWNTOWN_KIT.model,
        REALISTIC_CYCLIST.model,
        REALISTIC_PEOPLE.people,
        REALISTIC_RIDER,
        REALISTIC_RIDER_FEMALE,
        REALISTIC_RIDER_PACK.lod,
      ].sort(),
    );
    for (const file of files) {
      const output = OUTPUTS.find((each) => each.file === file);
      // #4387: or a modelling run, which writes its report as a Blender run does.
      expect(['blender', 'modelled'], file).toContain(output?.recipe.how);
      if (output?.recipe.how !== 'blender' && output?.recipe.how !== 'modelled') continue;
      const script = readFileSync(join(PIPELINE, output.recipe.script), 'utf8');
      for (const field of Object.keys(EXPECTED_REPORTS[file] ?? {})) {
        expect(script, `${file}: ${field}`).toContain(`"${field}": `);
      }
    }
    // #1293: `island_tree_02`'s two files were the first entries (#696's
    // repeated triangle), and went with the scan. No deleted file is required
    // of a run that can no longer make it.
    expect(files.filter((file) => /^(island_tree_02|tree_small_02)/.test(file))).toEqual([]);
  });

  it('passes a report with the counts required, and names a run that said another, or nothing', () => {
    // ⚠️ Until #1293 this was read on `island_tree_02.glb` and #696's
    // repeated triangle; that scan is deleted, so it is read on the pack's
    // rider, whose report is held the same way.
    const file = REALISTIC_RIDER_PACK.lod;
    const required = EXPECTED_REPORTS[file] ?? {};
    expect(Object.keys(required)).toContain('triangles');
    expect(reportFaults(file, { ...required, x: 2 })).toEqual([]);
    expect(reportFaults(file, { ...required, triangles: 0 })).toEqual([
      `${file}: its report says triangles 0, not ${String(required['triangles'])}`,
    ]);
    const silent = Object.fromEntries(
      Object.entries(required).filter(([field]) => field !== 'triangles'),
    );
    expect(reportFaults(file, silent)).toEqual([
      `${file}: its report says triangles nothing, not ${String(required['triangles'])}`,
    ]);
    expect(reportFaults(file, undefined)).toHaveLength(Object.keys(required).length);
    // A file nothing is required of passes whatever its report says — and a
    // deleted scan's is such a file now.
    expect(reportFaults('fir_sapling_medium_a.glb', undefined)).toEqual([]);
    expect(reportFaults('island_tree_02.glb', { repeatedTrianglesDropped: 0 })).toEqual([]);
  });
});

describe('ambientCG — #1274, the source ADR 0026 D-4 admits and nothing had read', () => {
  const rock = SOURCES.find((source) => source.id === 'Rock026') as AssetSource;

  /**
   * An ambientCG asset's page, as `ambientcg.com/view?id=Rock026` was read on
   * 2026-10-12: its downloads, each a link to the archive; its "Technique"
   * block, a `<span>` an entry; the "Dimensions" block after it, whose value is
   * a span too; and the licence, in the site's own answer further down.
   */
  const page = ({
    techniques = ['Surface Photogrammetry'],
    files = ['Rock026_1K-JPG.zip', 'Rock026_2K-JPG.zip'],
    licence = `Yes. ${AMBIENTCG_PHRASE}, making them free to use without attribution - even in commercial circumstances.`,
    more = '',
  }: {
    techniques?: readonly string[] | 'absent';
    files?: readonly string[];
    licence?: string;
    more?: string;
  } = {}): string => `
<title>Rock 045 | ambientCG</title>
<meta name="description" content="Get this asset for free under the Public Domain license.">
${files
  .map(
    (file) => `<a
      class="asset-download"
      data-file-name="${file}"
      href="https://ambientcg.com/get?file=${file}">download</a>`,
  )
  .join('\n')}
${
  techniques === 'absent'
    ? ''
    : `<div id="techniques">
  <div class="detail-title">Technique</div>
  <div class="detail-value">
${techniques.map((technique) => `    <span title="how it was made">\n\t\t${technique}\t\t</span>`).join('\n')}
  </div>
</div>`
}
<div id="dimensions">
  <div class="detail-title">Dimensions</div>
  <div class="detail-value"><span>ca. 240 cm × 240 cm</span></div>
</div>
<div class="faq-item"><h4>Are the assets really free for any purpose?</h4><p>${licence}</p></div>
${more}`;

  it('keeps an asset whose own page offers its archive, states CC0 and says it was measured', () => {
    expect(licenceVerdict(rock, page())).toEqual({
      kept: true,
      licence: 'CC0-1.0',
      evidence: AMBIENTCG_PHRASE,
      technique: 'Surface Photogrammetry',
    });
    // The other measured technique, and a page that names both.
    expect(licenceVerdict(rock, page({ techniques: ['Photometric Stereo'] }))).toMatchObject({
      kept: true,
      technique: 'Photometric Stereo',
    });
    expect(
      licenceVerdict(rock, page({ techniques: ['Surface Photogrammetry', 'Photometric Stereo'] })),
    ).toMatchObject({ kept: true, technique: 'Surface Photogrammetry, Photometric Stereo' });
  });

  it('reads the technique out of its own block, and nothing after it', () => {
    // The "Dimensions" value is a span too, directly after: read as a
    // technique it would refuse every asset there is.
    expect(ambientCgTechniques(page())).toEqual(['Surface Photogrammetry']);
    expect(ambientCgTechniques(page({ techniques: 'absent' }))).toEqual([]);
    expect(ambientCgTechniques(page({ techniques: [] }))).toEqual([]);
  });

  it('refuses an "approximated" asset, however its licence reads — #1274 item 4', () => {
    const verdict = licenceVerdict(rock, page({ techniques: ['Approximation'] }));
    expect(verdict.kept).toBe(false);
    expect(verdict.kept ? '' : verdict.reason).toMatch(/made by "Approximation"/);
    // And one that is partly approximated is approximated.
    expect(
      licenceVerdict(rock, page({ techniques: ['Surface Photogrammetry', 'Approximation'] })).kept,
    ).toBe(false);
  });

  it('refuses every technique it has not read as measured, a new one included', () => {
    expect(AMBIENTCG_TECHNIQUES_KEPT).toEqual(['Surface Photogrammetry', 'Photometric Stereo']);
    // The site's own spelling of procedural; its "unknown"; and one it has not invented yet.
    for (const technique of ['Prodedural', 'Other/Unknown', 'Neural Synthesis']) {
      const verdict = licenceVerdict(rock, page({ techniques: [technique] }));
      expect(verdict.kept, technique).toBe(false);
      expect(verdict.kept ? '' : verdict.reason, technique).toContain(`"${technique}"`);
    }
  });

  it('refuses a page that does not say how the asset was made: not known is not measured', () => {
    for (const techniques of ['absent', []] as const) {
      const verdict = licenceVerdict(rock, page({ techniques }));
      expect(verdict.kept).toBe(false);
      expect(verdict.kept ? '' : verdict.reason).toMatch(/does not say how the asset was made/);
    }
  });

  it('refuses a page that is not this asset’s own: another’s CC0 cannot vouch for this file', () => {
    // Another asset's page, word for word a kept one.
    const other = licenceVerdict(
      rock,
      page({ files: ['Rock027_1K-JPG.zip', 'Rock027_2K-JPG.zip'] }),
    );
    expect(other.kept).toBe(false);
    expect(other.kept ? '' : other.reason).toMatch(/does not offer Rock026_1K-JPG\.zip/);
    // This asset, at a size it is not published in.
    expect(licenceVerdict(rock, page({ files: ['Rock026_2K-JPG.zip'] })).kept).toBe(false);
    // And a longer name that merely ends with this one's is another file.
    expect(licenceVerdict(rock, page({ files: ['MossyRock026_1K-JPG.zip'] })).kept).toBe(false);
  });

  it('refuses a page that does not state the licence, or states a stricter one beside it', () => {
    // The site's own description says "Public Domain license": a label, not the grant.
    const unstated = licenceVerdict(rock, page({ licence: 'Free textures for everyone.' }));
    expect(unstated.kept).toBe(false);
    expect(unstated.kept ? '' : unstated.reason).toContain(AMBIENTCG_PHRASE);
    expect(licenceVerdict(rock, page({ more: '<p>This asset: CC-BY-NC-4.0</p>' })).kept).toBe(
      false,
    );
  });

  it('names the archive and its files as ambientCG does, and pins the archive whole', () => {
    expect(ambientCgArchive(rock)).toEqual({
      name: 'Rock026_1K-JPG.zip',
      url: 'https://ambientcg.com/get?file=Rock026_1K-JPG.zip',
      members: [{ path: 'Rock026_1K-JPG_Color.jpg' }, { path: 'Rock026_1K-JPG_NormalGL.jpg' }],
    });
    // A PNG archive's files are PNGs.
    expect(
      ambientCgArchive({
        ...rock,
        origin: { from: 'ambientcg', attribute: '2K-PNG', maps: ['Opacity'] },
      }).members,
    ).toEqual([{ path: 'Rock026_2K-PNG_Opacity.png' }]);
    // And it is refused for a source that is not ambientCG's.
    expect(() => ambientCgArchive(polyHaven)).toThrow(/not an ambientCG asset/);
  });

  it('reads an archive for ambientCG and for MakeHuman’s pack, and for nothing else', () => {
    expect(archiveOf(rock)).toEqual(ambientCgArchive(rock));
    const pack = SOURCES.find((source) => source.id === 'makehuman-system-assets') as AssetSource;
    expect(archiveOf(pack)?.name).toBe('makehuman_system_assets_cc0.zip');
    expect(archiveOf(pack)?.members.length).toBeGreaterThan(0);
    expect(archiveOf(polyHaven)).toBeUndefined();
    expect(archiveOf(makeHuman)).toBeUndefined();
  });

  it('takes each ground and structure surface at 1K, colour and OpenGL normal map, and makes two files of it', () => {
    expect(AMBIENTCG_GROUND_TEXTURES.length).toBeGreaterThan(0);
    // #1535: the pavement's by the same archive, maps and recipe.
    expect(AMBIENTCG_STRUCTURE_TEXTURES.map((texture) => texture.id)).toEqual(['PavingStones136']);
    for (const texture of [...AMBIENTCG_GROUND_TEXTURES, ...AMBIENTCG_STRUCTURE_TEXTURES]) {
      const source = SOURCES.find((each) => each.id === texture.id);
      expect(source?.licence, texture.id).toBe('CC0-1.0');
      expect(source?.licencePage, texture.id).toBe(`https://ambientcg.com/view?id=${texture.id}`);
      expect(source?.licencePhrase, texture.id).toBe(AMBIENTCG_PHRASE);
      // ⚠️ `NormalGL`, never `NormalDX`: three reads a normal map's green as
      // up, and the archive holds both.
      expect(source?.origin, texture.id).toEqual({
        from: 'ambientcg',
        attribute: '1K-JPG',
        maps: ['Color', 'NormalGL'],
      });
      const made = OUTPUTS.filter((output) => output.from === texture.id);
      expect(made.map((output) => output.file).sort(), texture.id).toEqual(
        [structureMapFiles(texture.id).colour, structureMapFiles(texture.id).normal].sort(),
      );
      for (const output of made) {
        expect(output.recipe, output.file).toMatchObject({
          how: 'blender',
          script: TEXTURE_SCRIPT,
        });
        const args = output.recipe.how === 'blender' ? output.recipe.args : [];
        const normal = output.file.includes('_nor_gl_');
        expect(args, output.file).toEqual([
          `${texture.id}_1K-JPG_${normal ? 'NormalGL' : 'Color'}.jpg`,
          '512',
          normal ? 'data' : 'colour',
        ]);
      }
    }
  });
});

describe('the digest lock — ADR 0026 D-5, #1274', () => {
  const locked = {
    files: [
      { path: 'Rock026_1K-JPG.zip', url: 'https://ambientcg.com/a', bytes: 3, sha256: 'aa' },
      { path: 'Rock026_1K-JPG_Color.jpg', url: 'https://ambientcg.com/b', bytes: 2, sha256: 'bb' },
    ],
  };

  it('passes a file whose path and SHA-256 are the ones the lock records', () => {
    expect(lockFault('Rock026', 'Rock026_1K-JPG.zip', 'aa', locked)).toBeUndefined();
    expect(lockFault('Rock026', 'Rock026_1K-JPG_Color.jpg', 'bb', locked)).toBeUndefined();
  });

  it('names a file whose bytes moved, with both digests', () => {
    expect(lockFault('Rock026', 'Rock026_1K-JPG.zip', 'cc', locked)).toBe(
      'Rock026/Rock026_1K-JPG.zip: not the input the lock records (aa, got cc); run with --lock only if re-basing on new inputs is intended',
    );
  });

  it('names a file the lock does not record at all, and a source it has never seen', () => {
    expect(lockFault('Rock026', 'Rock026_1K-JPG_Roughness.jpg', 'aa', locked)).toMatch(
      /Rock026_1K-JPG_Roughness\.jpg: not the input the lock records \(absent, got aa\)/,
    );
    expect(lockFault('Rock027', 'Rock027_1K-JPG.zip', 'aa', undefined)).toMatch(
      /\(absent, got aa\)/,
    );
  });

  it('never lets one file’s digest vouch for another: the path is part of the lock', () => {
    // The archive's digest, offered for the member, and the member's for the archive.
    expect(lockFault('Rock026', 'Rock026_1K-JPG_Color.jpg', 'aa', locked)).toMatch(
      /\(bb, got aa\)/,
    );
    expect(lockFault('Rock026', 'Rock026_1K-JPG.zip', 'bb', locked)).toMatch(/\(aa, got bb\)/);
  });
});

describe('the generated trees in the pipeline’s table — #1283, ADR 0049 D-1', () => {
  const locked = (id: string, sha256: string): InputLock['sources'][number] => ({
    id,
    licence: 'CC0-1.0',
    licencePage: `https://ambientcg.com/view?id=${id}`,
    evidence: AMBIENTCG_PHRASE,
    read: '2026-10-12',
    authors: 'ambientCG',
    technique: 'Surface Photogrammetry',
    files: [
      { path: `${id}.zip`, url: `https://ambientcg.com/get?file=${id}.zip`, bytes: 1, sha256 },
    ],
  });
  const lockOf = (digest: (id: string) => string): InputLock => ({
    sources: GENERATED_TREE_TEXTURES.map((texture) => locked(texture.id, digest(texture.id))),
  });
  const [tree] = GENERATED_TREES;
  if (tree === undefined) throw new Error('no generated tree');
  const species = speciesOf(tree);

  it('fetches each species’ bark and leaves once, with the maps the script reads', () => {
    const ids = GENERATED_TREE_TEXTURES.map((texture) => texture.id);
    expect(new Set(ids).size).toBe(ids.length);
    /** Every file a source is fetched for, as a run would name it. */
    const fetched = (id: string): readonly string[] => {
      const source = SOURCES.find((candidate) => candidate.id === id);
      if (source === undefined) throw new Error(`${id} is not a source`);
      if (source.origin.from === 'ambientcg') {
        return ambientCgArchive(source).members.map((member) => `${id}/${member.path}`);
      }
      // #1294: a Poly Haven asset's maps, named as its API names each file.
      if (source.origin.from !== 'polyhaven' || source.origin.select.type !== 'maps') {
        throw new Error(`${id}: neither ambientCG’s nor a Poly Haven asset’s maps`);
      }
      const { maps, resolution } = source.origin.select;
      const answer = Object.fromEntries(
        maps.map((map) => [
          map,
          {
            [resolution]: {
              jpg: {
                url: `https://dl.polyhaven.org/x/${id}_${map}_${resolution}.jpg`,
                md5: 'm',
                size: 1,
              },
            },
          },
        ]),
      );
      return polyHavenFiles(id, source.origin.select, answer).map((file) => `${id}/${file.path}`);
    };
    let fromPolyHaven = 0;
    for (const each of GENERATED_SPECIES) {
      expect(ids, each.id).toContain(each.bark.source);
      expect(ids, each.id).toContain(each.sprig.source);
      const maps = generatedTreeMaps(each);
      const bark = [maps.barkColour, maps.barkNormal];
      const leaf = [maps.leafColour, maps.leafOpacity, maps.leafNormal];
      // Five different files: a species never reads one map as two.
      expect(new Set([...bark, ...leaf]).size, each.id).toBe(5);
      if (each.bark.source === each.sprig.source) {
        // One asset is both: every file fetched of it is one the run reads.
        expect([...bark, ...leaf].sort(), each.id).toEqual([...fetched(each.bark.source)].sort());
        fromPolyHaven += 1;
        continue;
      }
      // Every path a run reads is a member the archive of its source is taken for.
      expect([...bark].sort(), each.id).toEqual([...fetched(each.bark.source)].sort());
      expect([...leaf].sort(), each.id).toEqual([...fetched(each.sprig.source)].sort());
    }
    // The fir's five maps and, since #4640, the pine's, by the names Poly Haven gives them.
    expect(fromPolyHaven).toBe(2);
    const pine = GENERATED_SPECIES.find((each) => each.id === 'pine');
    if (pine === undefined) throw new Error('there is a pine');
    expect(generatedTreeMaps(pine)).toEqual({
      barkColour: 'pine_tree_01/pine_tree_01_bark_diff_1k.jpg',
      barkNormal: 'pine_tree_01/pine_tree_01_bark_nor_gl_1k.jpg',
      leafColour: 'pine_tree_01/pine_tree_01_twig_diff_1k.jpg',
      leafOpacity: 'pine_tree_01/pine_tree_01_twig_alpha_1k.jpg',
      leafNormal: 'pine_tree_01/pine_tree_01_twig_nor_gl_1k.jpg',
    });
    const fir = GENERATED_SPECIES.find((each) => each.id === 'fir');
    if (fir === undefined) throw new Error('there is a fir');
    expect(POLY_HAVEN_TREE_RESOLUTION).toBe('1k');
    expect(generatedTreeMaps(fir)).toEqual({
      barkColour: 'fir_tree_01/fir_tree_01_bark_diff_1k.jpg',
      barkNormal: 'fir_tree_01/fir_tree_01_bark_nor_gl_1k.jpg',
      leafColour: 'fir_tree_01/fir_tree_01_twig_diff_1k.jpg',
      leafOpacity: 'fir_tree_01/fir_tree_01_twig_alpha_1k.jpg',
      leafNormal: 'fir_tree_01/fir_tree_01_twig_nor_gl_1k.jpg',
    });
    // And an oak's are still ambientCG's own names.
    expect(generatedTreeMaps(species).leafOpacity).toBe(
      `${species.sprig.source}/${species.sprig.source}_1K-JPG_Opacity.jpg`,
    );
    // A bark gives two maps and a leaf atlas three: the opacity is the cut-out.
    expect(Object.values(GENERATED_BARK_MAPS)).toEqual(['Color', 'NormalGL']);
    expect(Object.values(GENERATED_LEAF_MAPS)).toEqual(['Color', 'Opacity', 'NormalGL']);
  });

  it('writes a full level’s two strips beside it, and nothing beside a middle level', () => {
    for (const each of GENERATED_TREES) {
      const full = OUTPUTS.find((output) => output.file === `${each.name}.glb`);
      const middle = OUTPUTS.find((output) => output.file === `${each.name}-middle.glb`);
      expect(full?.recipe).toMatchObject({ how: 'generated', tree: each.name, level: 'full' });
      expect(middle?.recipe).toMatchObject({ how: 'generated', tree: each.name, level: 'middle' });
      if (full === undefined || middle === undefined) throw new Error(`${each.name}: no output`);
      expect(alsoWritten(full.recipe).map((also) => also.file)).toEqual([
        `${each.name}-impostor.ktx2`,
        `${each.name}-impostor-normals.ktx2`,
      ]);
      // A strip is a cut-out read as `TextureLoader` read it; its normals are data.
      expect(alsoWritten(full.recipe).map((also) => also.ktx2)).toEqual([
        { encoding: 'colour-alpha', origin: 'bottom-left' },
        { encoding: 'normal', origin: 'bottom-left' },
      ]);
      expect(alsoWritten(middle.recipe)).toEqual([]);
      // A full level's maps are encoded; a middle level has none to encode.
      expect(full.recipe).toMatchObject({ images: 'ktx2' });
      expect(middle.recipe).not.toHaveProperty('images');
      for (const file of [full.file, middle.file, ...alsoWritten(full.recipe).map((a) => a.file)]) {
        expect(shippedFiles(), file).toContain(file);
      }
    }
    // And a recipe that writes nothing else says so.
    expect(alsoWritten({ how: 'verbatim', file: 'x' })).toEqual([]);
  });

  it('digests a tree’s input over its geometry at both levels and both assets it wears', () => {
    const lock = lockOf((id) => (id === species.bark.source ? 'a' : 'b').repeat(64));
    const digest = generatedInputDigest(tree, lock);
    expect(digest).toBe(
      inputDigest([
        { path: `generated-trees.ts#${tree.name}.full`, sha256: tree.geometry.full },
        { path: `generated-trees.ts#${tree.name}.middle`, sha256: tree.geometry.middle },
        // #1289's review: and what only Blender reads of each level's run.
        {
          path: `generated-trees.ts#${tree.name}.full.run`,
          sha256: runNumbersDigest(tree, 'full'),
        },
        {
          path: `generated-trees.ts#${tree.name}.middle.run`,
          sha256: runNumbersDigest(tree, 'middle'),
        },
        { path: `${species.bark.source}/${species.bark.source}.zip`, sha256: 'a'.repeat(64) },
        { path: `${species.sprig.source}/${species.sprig.source}.zip`, sha256: 'b'.repeat(64) },
      ]),
    );
    // It moves with the seed's geometry at either level…
    for (const level of ['full', 'middle'] as const) {
      expect(
        generatedInputDigest(
          { ...tree, geometry: { ...tree.geometry, [level]: 'c'.repeat(64) } },
          lock,
        ),
        level,
      ).not.toBe(digest);
    }
    // …and with either download.
    expect(
      generatedInputDigest(
        tree,
        lockOf((id) => (id === species.bark.source ? 'd' : 'b').repeat(64)),
      ),
    ).not.toBe(digest);
    expect(
      generatedInputDigest(
        tree,
        lockOf((id) => (id === species.bark.source ? 'a' : 'd').repeat(64)),
      ),
    ).not.toBe(digest);
    // A lock that does not hold what the tree wears is refused, not digested short.
    expect(() => generatedInputDigest(tree, { sources: [] })).toThrow(/is not in the lock/);
  });

  it('moves a tree’s input with every number only Blender reads — #1289’s review', () => {
    // The reviewer turned one shoot of the oak's sprig from 48° to 30° and
    // every test stayed green, although the shipped leaf card is drawn from
    // it: the generator reads none of these, so no geometry digest moves.
    const lock = lockOf((id) => (id === species.bark.source ? 'a' : 'b').repeat(64));
    const digest = generatedInputDigest(tree, lock);
    const { sprig } = species;
    if ('rects' in sprig) throw new Error('the first tree’s atlas is a grid');
    const firstLeaf = sprig.leaves[0];
    if (firstLeaf === undefined) throw new Error('a sprig has leaves');
    const turned = [{ ...firstLeaf, turn: firstLeaf.turn + 1 }, ...sprig.leaves.slice(1)];
    const edits: Readonly<Record<string, GeneratedSpecies>> = {
      'a leaf’s turn, which a shoot’s heading sets': {
        ...species,
        sprig: { ...sprig, leaves: turned },
      },
      'a leaf fewer': { ...species, sprig: { ...sprig, leaves: sprig.leaves.slice(1) } },
      'the atlas’s grid': { ...species, sprig: { ...sprig, grid: [sprig.grid[1], sprig.grid[0]] } },
      'the atlas’s turn': { ...species, sprig: { ...sprig, atlasTurn: sprig.atlasTurn + 90 } },
      'the tone': { ...species, sprig: { ...sprig, tone: [sprig.tone[0], sprig.tone[1], 0.51] } },
      'the card’s pixels': { ...species, sprig: { ...sprig, pixels: sprig.pixels * 2 } },
      'the card’s normal pixels': {
        ...species,
        sprig: { ...sprig, normalPixels: sprig.normalPixels * 2 },
      },
      'the bark’s pixels': {
        ...species,
        bark: { ...species.bark, pixels: species.bark.pixels * 2 },
      },
      'the impostor’s frame': {
        ...species,
        impostor: { ...species.impostor, frame: [species.impostor.frame[0] + 16, 256] },
      },
      'the impostor’s normal frame': {
        ...species,
        impostor: { ...species.impostor, normalFrame: [species.impostor.normalFrame[0] + 16, 96] },
      },
    };
    const seen = new Set([digest]);
    for (const [what, edited] of Object.entries(edits)) {
      const moved = generatedInputDigest(tree, lock, edited);
      expect(moved, what).not.toBe(digest);
      seen.add(moved);
    }
    // Each its own digest: none of the ten is read as another.
    expect(seen.size).toBe(Object.keys(edits).length + 1);
    // And the species handed in unchanged is the tree's own.
    expect(generatedInputDigest(tree, lock, species)).toBe(digest);
    // A full level and a middle level are told different things, and both are recorded.
    expect(runNumbersDigest(tree, 'full')).not.toBe(runNumbersDigest(tree, 'middle'));
  });

  it('digests a fir’s one asset once, and moves with every number of a rectangle — #1294', () => {
    const fir = GENERATED_TREES.find((each) => each.species === 'fir');
    if (fir === undefined) throw new Error('there is a generated fir');
    const firSpecies = speciesOf(fir);
    // Its bark and its sprigs are one Poly Haven asset.
    expect(firSpecies.bark.source).toBe(firSpecies.sprig.source);
    const lock = lockOf(() => 'a'.repeat(64));
    const digest = generatedInputDigest(fir, lock);
    expect(digest).toBe(
      inputDigest([
        ...(['full', 'middle'] as const).flatMap((level) => [
          { path: `generated-trees.ts#${fir.name}.${level}`, sha256: fir.geometry[level] },
          {
            path: `generated-trees.ts#${fir.name}.${level}.run`,
            sha256: runNumbersDigest(fir, level),
          },
        ]),
        // Once: named twice it would be two lines of one file.
        {
          path: `${firSpecies.bark.source}/${firSpecies.bark.source}.zip`,
          sha256: 'a'.repeat(64),
        },
      ]),
    );
    const { sprig } = firSpecies;
    if (!('rects' in sprig)) throw new Error('the fir’s atlas is rectangles');
    const [first, ...rest] = sprig.rects;
    if (first === undefined) throw new Error('the fir’s atlas has rectangles');
    const seen = new Set([digest]);
    for (const key of ['x', 'y', 'width', 'height', 'turn'] as const) {
      const moved = generatedInputDigest(fir, lock, {
        ...firSpecies,
        sprig: { ...sprig, rects: [{ ...first, [key]: first[key] + 1 }, ...rest] },
      });
      expect(moved, key).not.toBe(digest);
      seen.add(moved);
    }
    expect(seen.size).toBe(6);
    // A rectangle fewer, and the same rectangles in another order.
    expect(
      generatedInputDigest(fir, lock, { ...firSpecies, sprig: { ...sprig, rects: rest } }),
    ).not.toBe(digest);
    expect(
      generatedInputDigest(fir, lock, {
        ...firSpecies,
        sprig: { ...sprig, rects: [...rest, first] },
      }),
    ).not.toBe(digest);
  });
});

describe('the PSX cars: a placed archive with no Sketchfab record — #2847, ADR 0085', () => {
  const source = SOURCES.find((each) => each.id === DELIVERY_CAR_SOURCE.id) as AssetSource;
  const lock = JSON.parse(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'inputs.lock.json'), 'utf8'),
  ) as InputLock;

  it('is held to its own page’s words, never to a Sketchfab record it has not got', () => {
    expect(
      licenceVerdict(source, '<p>This game assets is licensed under a CC0 1.0 Universal.</p>'),
    ).toMatchObject({ kept: true, licence: 'CC0-1.0' });
    expect(licenceVerdict(source, '<span>Creative Commons CC0</span>')).toMatchObject({
      kept: false,
    });
    expect(
      licenceVerdict(
        source,
        '<p>This game assets is licensed under a CC0 1.0 Universal.</p><p>CC BY-NC 4.0</p>',
      ),
    ).toMatchObject({ kept: false });
    expect(sketchfabVerdict(source, '{}')).toEqual({
      kept: false,
      reason: `${source.id}: not a Sketchfab model`,
    });
  });

  it('records where it came from and whom it credits, though CC0 asks for no credit', () => {
    for (const file of [REALISTIC_DELIVERY_CAR, REALISTIC_DELIVERY_CAR_ATLAS]) {
      const record = Object.fromEntries(assetRecord(file, lock, 'digest'));
      expect(record.source, file).toMatch(/^itch\.io \(the owner’s download, #2847\), /);
      expect(record.licence, file).toBe('CC0-1.0');
      expect(record.creator, file).toBe('GGBotNet');
      expect(record.url, file).toBe(DELIVERY_CAR_SOURCE.page);
      expect(record.script, file).toBe('apps/web/tools/realistic/blender/process_vehicle.py');
    }
    // The atlas is the same run's second file, encoded after it.
    expect(
      Object.fromEntries(assetRecord(REALISTIC_DELIVERY_CAR_ATLAS, lock, 'digest')).tool,
    ).toMatch(/^Blender .*, then KTX-Software /);
    // A Sketchfab house model still says Sketchfab, and a CC0 file with no credit names none.
    const house = Object.fromEntries(assetRecord('rva_duplex_02a.glb', lock, 'digest'));
    expect(house.source).toMatch(/^Sketchfab \(the owner’s download, #1585\), /);
    const lamp = Object.fromEntries(assetRecord('street_lamp_01.glb', lock, 'digest'));
    expect(lamp.creator).toBeUndefined();
  });

  it('names the bodies the renderer reads, in the atlas’s order, each inside the parked car’s footprint', () => {
    expect(DELIVERY_CAR_SOURCE.bodies.map((body) => body.name)).toEqual([
      ...REALISTIC_DELIVERY_CAR_BODIES,
    ]);
    for (const body of DELIVERY_CAR_SOURCE.bodies) {
      // A real car's length, and no longer than the footprint the rider hits.
      expect(body.lengthMetres, body.name).toBeGreaterThanOrEqual(4.2);
      expect(body.lengthMetres, body.name).toBeLessThanOrEqual(
        2 * OBSTACLE_KINDS['parked-car'].halfLength,
      );
    }
    expect(DELIVERY_CAR_SOURCE.widthMetres).toBe(2 * OBSTACLE_KINDS['parked-car'].halfWidth);
  });
});

describe('the field life: modelled here — #3286, and #4387 since the owner’s ruling of 2026-12-14', () => {
  const lock = JSON.parse(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'inputs.lock.json'), 'utf8'),
  ) as InputLock;

  it('asks its run for every shape the view reads, by name, and reads nothing downloaded', () => {
    const output = OUTPUTS.find((each) => each.file === REALISTIC_FIELD_LIFE);
    expect(output?.recipe.how).toBe('modelled');
    if (output?.recipe.how !== 'modelled') return;
    expect(output.recipe.script).toBe(FIELD_LIFE_SCRIPT);
    expect(output.recipe.args.map((each) => each.split('|')[0])).toEqual(
      FIELD_LIFE_NODES.map((node) => node.name),
    );
    // Each shape is told its kind, its level and the ceiling it is held to.
    for (const [index, arg] of output.recipe.args.entries()) {
      const node = FIELD_LIFE_NODES[index] as (typeof FIELD_LIFE_NODES)[number];
      const [, kind, pose, coat, , level, most] = arg.split('|');
      expect(kind, node.name).toBe(node.kind);
      expect(pose, node.name).toBe(node.pose);
      if (node.kind !== 'bale') {
        expect(coat, node.name).toBe(node.coat);
        expect(level, node.name).toBe(node.level);
      }
      expect(Number(most), node.name).toBe(
        FIELD_LIFE_SHAPE_TRIANGLES[node.kind === 'bale' ? 'bale' : node.level],
      );
    }
    // Nothing is downloaded for it: no source, and nothing in the lock.
    expect(output.from).toBe(MODELLED_FROM);
    expect(SOURCES.some((each) => each.id === output.from)).toBe(false);
    expect(lock.sources.some((each) => each.id === 'quaternius-farm-animal-pack')).toBe(false);
  });

  it('is recorded as this repository’s own CC0 work, its input the script it is modelled by', () => {
    const record = Object.fromEntries(assetRecord(REALISTIC_FIELD_LIFE, lock, 'digest'));
    expect(record.licence).toBe('CC0-1.0');
    expect(record.read).toBe(FIELD_LIFE_MODELLED_ON);
    expect(record.source).toMatch(/^This repository, #4387 \(https:\/\/github\.com\//);
    expect(record.creator).toBeUndefined();
    expect(record.input).toBe('apps/web/tools/realistic/blender/process_field_life.py');
    expect(record.script).toBe('apps/web/tools/realistic/blender/process_field_life.py');
    expect(record.tool).toBe(PINNED_BLENDER);
    // The digest of the committed script's bytes, read here on their own.
    expect(record.inputsha256).toBe(
      createHash('sha256')
        .update(
          readFileSync(
            join(dirname(fileURLToPath(import.meta.url)), 'blender', 'process_field_life.py'),
          ),
        )
        .digest('hex'),
    );
  });
});

describe('the people of Microsoft’s Rocketbox library — #5034, ADR 0121', () => {
  const source = SOURCES.find(({ id }) => id === 'microsoft-rocketbox') as AssetSource;
  const output = OUTPUTS.find(({ file }) => file === REALISTIC_PEOPLE.people) as OutputSpec;

  it('reads twelve people and nine movements at one commit, and nothing else of the library', () => {
    expect(ROCKETBOX_FILES.filter((path) => /^Assets\/Avatars\/.*\.fbx$/.test(path))).toHaveLength(
      12,
    );
    expect(ROCKETBOX_FILES.filter((path) => path.startsWith('Assets/Animations/'))).toHaveLength(9);
    // ADR 0121 D-5: adults.
    expect(ROCKETBOX_FILES.filter((path) => /child/i.test(path))).toEqual([]);
    if (source.origin.from !== 'urls') throw new Error(source.origin.from);
    for (const { path, url } of source.origin.files) {
      expect(url).toBe(
        `https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/${ROCKETBOX_COMMIT}/${path}`,
      );
    }
  });

  it('ships every clip it reads, and every person', () => {
    const read = ROCKETBOX_FILES.flatMap(
      (path) => /motextr_\w+\/(\w+)\.max\.fbx$/.exec(path)?.[1] ?? [],
    );
    expect(read.sort()).toEqual([...SHIPPED_CLIPS].sort());
    const people = ROCKETBOX_FILES.flatMap((path) => /Export\/(\w+)\.fbx$/.exec(path)?.[1] ?? []);
    const shipped = readFileSync(
      fileURLToPath(new URL(`../../public/realistic/${REALISTIC_PEOPLE.people}`, import.meta.url)),
    );
    const bytes = Uint8Array.from(shipped).buffer;
    expect(
      readPeopleFile(bytes)
        .bodies.map(({ name }) => name)
        .sort(),
    ).toEqual(people.sort());
  });

  it('credits Microsoft, by its own copyright line, in all four files’ rows', () => {
    const files = shippedFiles().filter((file) => file.startsWith('people'));
    expect(files.sort()).toEqual(Object.values(REALISTIC_PEOPLE).sort());
    expect(output.credit?.creator).toContain('Copyright (c) 2020 Microsoft');
  });
});
