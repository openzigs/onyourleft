// SPDX-License-Identifier: AGPL-3.0-or-later

import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { shippedFiles } from '../../tools/realistic/sources';
import {
  isPhotographic,
  isRealisticVegetation,
  PHOTOGRAPHIC_STRUCTURE_SURFACES,
  REALISTIC_BOUNDARY_PARTS,
  REALISTIC_BUILDING_SURFACES,
  REALISTIC_STRUCTURE_SURFACES,
  surfaceRepeat,
  TOWN_STRUCTURE_SURFACES,
  REALISTIC_BROADLEAVES,
  REALISTIC_CONIFERS,
  REALISTIC_TREE_MAKING,
  REALISTIC_DIRECTORY,
  REALISTIC_TREE_SETS,
  REALISTIC_TREES_DEFAULT,
  REALISTIC_VEGETATION,
  REALISTIC_VEGETATION_KINDS,
  realisticFiles,
  realisticUrl,
  realisticVegetation,
  realisticWorldChosenText,
  realisticWorldNotice,
} from './realistic-assets';
import { SCATTER_KINDS } from './scatter';
import { SCENERY_PLAN } from './scenery-plan';

const COMMITTED = readdirSync(fileURLToPath(new URL('../../public/realistic/', import.meta.url)));

describe('what the renderer loads is what the pipeline ships — #430', () => {
  it('names exactly the committed files, in both directions', () => {
    // A file the pipeline ships and the renderer never loads is APK weight for
    // nothing; a file the renderer loads and nothing ships is a 404 on the
    // tablet and a world that silently stays stylised.
    expect([...realisticFiles()].sort()).toEqual([...COMMITTED].sort());
    expect([...realisticFiles()].sort()).toEqual([...shippedFiles()].sort());
  });

  it('names each file once', () => {
    expect(new Set(realisticFiles()).size).toBe(realisticFiles().length);
  });

  it('serves them under one directory, which is what the precache excludes', () => {
    for (const file of realisticFiles()) {
      expect(realisticUrl(file)).toBe(`/${REALISTIC_DIRECTORY}${file}`);
    }
  });
});

describe('the mapped towns’ surfaces — #1548', () => {
  const isTown = (surface: string): boolean =>
    (TOWN_STRUCTURE_SURFACES as readonly string[]).includes(surface);

  it('are three photographic surfaces, loaded with the rest, and worn by no procedural kind yet', () => {
    expect([...TOWN_STRUCTURE_SURFACES]).toEqual(['render', 'concrete', 'flat-roof']);
    for (const surface of TOWN_STRUCTURE_SURFACES) {
      expect(isPhotographic(surface), surface).toBe(true);
      // Loaded: the renderer loads exactly this list's maps.
      expect(PHOTOGRAPHIC_STRUCTURE_SURFACES, surface).toContain(surface);
    }
    expect(PHOTOGRAPHIC_STRUCTURE_SURFACES.filter(isTown)).toEqual([...TOWN_STRUCTURE_SURFACES]);
    // Their wearers are #1540's mapped buildings: a procedural kind wearing
    // one would be a change to how every farmstead looks, which #1548 is not.
    const worn = [
      ...Object.values(REALISTIC_BUILDING_SURFACES).flatMap((roles) => Object.values(roles)),
      ...Object.values(REALISTIC_BOUNDARY_PARTS).flat(),
    ];
    for (const surface of TOWN_STRUCTURE_SURFACES) expect(worn, surface).not.toContain(surface);
  });

  it('repeats a 2:1 map twice as far across as up, and a square one the same both ways', () => {
    expect(surfaceRepeat(REALISTIC_STRUCTURE_SURFACES.render)).toEqual({ across: 4, up: 2 });
    expect(surfaceRepeat(REALISTIC_STRUCTURE_SURFACES.concrete)).toEqual({ across: 2, up: 2 });
    expect(surfaceRepeat(REALISTIC_STRUCTURE_SURFACES['flat-roof'])).toEqual({
      across: 1.9,
      up: 1.9,
    });
    // Every procedural surface is square, and its repeat is what it was.
    for (const surface of PHOTOGRAPHIC_STRUCTURE_SURFACES.filter((each) => !isTown(each))) {
      const maps = REALISTIC_STRUCTURE_SURFACES[surface];
      expect(surfaceRepeat(maps), surface).toEqual({
        across: maps.tileMetres,
        up: maps.tileMetres,
      });
    }
  });
});

describe('the kinds layer 2 replaces — ADR 0026 D-12, #474', () => {
  it('are the trees, the shrub and the rock, and not the post', () => {
    // ADR 0022 D-3's `post` stays procedural in both worlds (ADR 0026 D-3).
    expect([...REALISTIC_VEGETATION_KINDS].sort()).toEqual([
      'rock',
      'shrub',
      'tree-broadleaf',
      'tree-conifer',
    ]);
    expect(isRealisticVegetation('post')).toBe(false);
    expect(isRealisticVegetation('building')).toBe(false);
    for (const kind of REALISTIC_VEGETATION_KINDS) {
      expect(SCATTER_KINDS, kind).toContain(kind);
      expect(isRealisticVegetation(kind)).toBe(true);
      expect(REALISTIC_VEGETATION[kind].length, kind).toBeGreaterThan(0);
    }
  });

  it('gives every tree an impostor — its own, or the first seed of its species’ — and nothing else one', () => {
    for (const trees of REALISTIC_TREE_SETS) {
      for (const kind of REALISTIC_VEGETATION_KINDS) {
        const models = realisticVegetation(trees)[kind];
        for (const model of models) {
          // #4640: a strip of its own, or the name of the tree whose it is drawn as.
          expect(model.impostor !== undefined || model.distantAs !== undefined, model.name).toBe(
            kind.startsWith('tree-'),
          );
          expect(model.impostor !== undefined && model.distantAs !== undefined).toBe(false);
          // #630: and its normals, exactly when it has a strip.
          expect(model.impostorNormals !== undefined, model.name).toBe(
            model.impostor !== undefined,
          );
          if (model.distantAs === undefined) continue;
          // The picture is a tree of the same kind and the same species (its
          // name but for the seed's letter), listed BEFORE it — the loader
          // reads them in order — and with a strip of its own.
          const at = models.findIndex((each) => each.name === model.distantAs);
          expect(at, model.name).toBeGreaterThanOrEqual(0);
          expect(at, model.name).toBeLessThan(models.indexOf(model));
          expect(models[at]?.impostor, model.name).toBeDefined();
          expect(model.distantAs.slice(0, -1), model.name).toBe(model.name.slice(0, -1));
        }
      }
    }
  });

  it('keeps one distant picture a species: seven strips for twenty-one generated trees — #4640', () => {
    const generated = [...REALISTIC_BROADLEAVES.generated, ...REALISTIC_CONIFERS.generated];
    expect(generated).toHaveLength(21);
    const pictures = generated.filter((model) => model.impostor !== undefined);
    expect(pictures.map((model) => model.name).sort()).toEqual([
      'generated_birch_a',
      'generated_fir_a',
      'generated_hornbeam_a',
      'generated_maple_a',
      'generated_oak_a',
      'generated_pine_a',
      'generated_plane_a',
    ]);
    // No strip is committed for a tree that is drawn as another's.
    for (const model of generated) {
      expect(COMMITTED.includes(`${model.name}-impostor.ktx2`), model.name).toBe(
        model.distantAs === undefined,
      );
      expect(COMMITTED.includes(`${model.name}-impostor-normals.ktx2`), model.name).toBe(
        model.distantAs === undefined,
      );
    }
  });

  it('gives every tree a middle level of detail and nothing else one — #617', () => {
    for (const trees of REALISTIC_TREE_SETS) {
      for (const kind of REALISTIC_VEGETATION_KINDS) {
        for (const model of realisticVegetation(trees)[kind]) {
          expect(model.middle !== undefined, model.name).toBe(kind.startsWith('tree-'));
          if (model.middle !== undefined) expect(model.middle).toBe(`${model.name}-middle.glb`);
        }
      }
    }
  });
});

describe('the sets of trees — #1283, #1294, ADR 0049 D-1', () => {
  it('draws a ride with the generated trees, and keeps the scanned firs beside them', () => {
    expect(REALISTIC_TREES_DEFAULT).toBe('generated');
    expect([...REALISTIC_TREE_SETS].sort()).toEqual(['generated', 'scanned-conifers']);
    // What a ride draws is the default set's table, the very object.
    expect(REALISTIC_VEGETATION).toEqual(realisticVegetation(REALISTIC_TREES_DEFAULT));
    expect(REALISTIC_VEGETATION['tree-broadleaf']).toBe(REALISTIC_BROADLEAVES.generated);
    // #1294: and its conifers are the generated firs.
    expect(REALISTIC_VEGETATION['tree-conifer']).toBe(REALISTIC_CONIFERS.generated);
    // #4640: three firs and three pines, the two firs there were still first.
    expect(REALISTIC_CONIFERS.generated.map((model) => model.name)).toEqual([
      'generated_fir_a',
      'generated_fir_b',
      'generated_fir_c',
      'generated_pine_a',
      'generated_pine_b',
      'generated_pine_c',
    ]);
    // The scanned firs are the conifers every realistic world drew until #1294.
    expect(REALISTIC_CONIFERS.scanned.map((model) => model.name)).toEqual([
      'fir_sapling_medium_a',
      'fir_sapling_medium_b',
    ]);
    // Still committed, and still named for the precache rule and the budget —
    // every tree of either making.
    for (const model of [
      ...REALISTIC_CONIFERS.scanned,
      ...REALISTIC_BROADLEAVES.generated,
      ...REALISTIC_CONIFERS.generated,
    ]) {
      for (const file of [model.file, model.impostor, model.impostorNormals, model.middle]) {
        // A tree drawn far off as another's has no strip to name (#4640).
        if (file === undefined) continue;
        expect(realisticFiles(), model.name).toContain(file);
        expect(COMMITTED, model.name).toContain(file);
      }
    }
    // Each file once, though both sets name the broadleaves.
    expect(new Set(realisticFiles()).size).toBe(realisticFiles().length);
  });

  it('ships no scanned broadleaf, in any set, table or committed file — #1293', () => {
    // The owner's ruling of 2026-11-26: the two Poly Haven broadleaf scans a
    // default ride had not drawn since #1283 are deleted, not hidden. Named
    // here by the names they had, because a table that no longer lists them
    // cannot be asked for them.
    const deleted = (file: string): boolean => /^(island_tree_02|tree_small_02)/.test(file);
    expect(COMMITTED.filter(deleted)).toEqual([]);
    expect(realisticFiles().filter(deleted)).toEqual([]);
    expect(shippedFiles().filter(deleted)).toEqual([]);
    // The broadleaves have one making, and no set draws another.
    expect(Object.keys(REALISTIC_BROADLEAVES)).toEqual(['generated']);
    expect(REALISTIC_TREE_SETS).not.toContain('scanned');
    for (const trees of REALISTIC_TREE_SETS) {
      expect(realisticVegetation(trees)['tree-broadleaf'], trees).toBe(
        REALISTIC_BROADLEAVES.generated,
      );
    }
    // Non-vacuity: the pattern is the shape of a tree's four files, and the
    // scanned firs that DO still ship are found by the same shape.
    const fir = (file: string): boolean => /^fir_sapling_medium_[ab]/.test(file);
    expect(COMMITTED.filter(fir)).toHaveLength(8);
  });

  it('differs between the sets in its trees alone, each set the making its name says', () => {
    expect(REALISTIC_TREE_MAKING).toEqual({
      generated: { broadleaves: 'generated', conifers: 'generated' },
      'scanned-conifers': { broadleaves: 'generated', conifers: 'scanned' },
    });
    for (const trees of REALISTIC_TREE_SETS) {
      const set = realisticVegetation(trees);
      expect(set['tree-broadleaf'], trees).toBe(
        REALISTIC_BROADLEAVES[REALISTIC_TREE_MAKING[trees].broadleaves],
      );
      expect(set['tree-conifer'], trees).toBe(
        REALISTIC_CONIFERS[REALISTIC_TREE_MAKING[trees].conifers],
      );
      // The shrubs and the rock are the same files in every set.
      for (const kind of ['shrub', 'rock'] as const) {
        expect(set[kind], `${trees} ${kind}`).toEqual(realisticVegetation('generated')[kind]);
      }
    }
    // No fir is in both makings; the broadleaves have one (#1293).
    const firs = (making: 'generated' | 'scanned'): string[] =>
      REALISTIC_CONIFERS[making].map((each) => each.name);
    expect(firs('generated').some((name) => firs('scanned').includes(name))).toBe(false);
    // As many generated firs as scanned ones where there is no map: a tree
    // is a draw call a level a SHAPE, and the firs add none (#1289's review,
    // #1294). #4640's third fir and its pines are a mapped setting's alone.
    expect(new Set(SCENERY_PLAN.wild['tree-conifer']).size).toBe(REALISTIC_CONIFERS.scanned.length);
    expect([...new Set(SCENERY_PLAN.wild['tree-conifer'])]).toEqual(
      REALISTIC_CONIFERS.generated.slice(0, 2).map((model) => model.name),
    );
  });

  it('gives a rider more shapes than the scans did, two species turn about', () => {
    const every = REALISTIC_BROADLEAVES.generated.map((model) => model.name);
    expect(new Set(every).size).toBe(every.length);
    for (const name of every) expect(name).toMatch(/^generated_[a-z]+_[a-z]$/);
    // The four the world with no map draws, which come first (#4640 added
    // eleven after them, which a mapped setting plants by its own table).
    const names = every.slice(0, 4);
    // The scans were two trees (`island_tree_02`, `tree_small_02`), until #1293.
    expect(names.length).toBeGreaterThan(2);
    expect([...new Set(SCENERY_PLAN.wild['tree-broadleaf'])]).toEqual(names);
    // An item's variant picks modulo the count, so neighbouring slots are
    // different SPECIES: no two of one stand side by side in the table.
    const species = names.map((name) => name.split('_')[1]);
    expect(new Set(species).size).toBeGreaterThanOrEqual(2);
    species.forEach((each, at) => {
      expect(each, names[at]).not.toBe(species[(at + 1) % species.length]);
    });
  });
});

describe('what a rider is told when the realistic world is not what they ride in — ADR 0026 D-7', () => {
  it('says nothing when it loaded', () => {
    expect(realisticWorldNotice({ loaded: true })).toBeUndefined();
  });

  it('says it is not kept offline, when the browser was offline — the expected case', () => {
    const notice = realisticWorldNotice({
      loaded: false,
      offline: true,
      detail: 'Failed to fetch',
    });
    expect(notice).toMatch(/offline/);
    expect(notice).toMatch(/standard world/);
  });

  it('says only that it could not load otherwise, and never the failure’s own words', () => {
    const notice = realisticWorldNotice({
      loaded: false,
      offline: false,
      detail: 'shrub_02_c.glb: 404 Not Found',
    });
    expect(notice).toMatch(/could not be loaded/);
    expect(notice).toMatch(/standard world/);
    expect(notice).not.toMatch(/404|shrub/);
  });
});

describe('what a rider is told inside the Android shell, where the set ships in the APK — #478', () => {
  const offline = { loaded: false, offline: true, detail: 'Failed to fetch' } as const;

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('never says it is not kept on the device, because in the shell it is', () => {
    const notice = realisticWorldNotice(offline, true);
    expect(notice).not.toMatch(/offline|not kept/);
    expect(notice).toMatch(/could not be loaded/);
    expect(notice).toMatch(/standard world/);
  });

  it('still says so in a browser, which is the case the sentence is for', () => {
    expect(realisticWorldNotice(offline, false)).toMatch(/not kept on this device/);
  });

  it('asks the shell question the way this client does — the Capacitor global', () => {
    // Inside the shell, with no second argument: the global decides.
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'android' });
    expect(realisticWorldNotice(offline)).toMatch(/could not be loaded/);
    // Capacitor's WEB build defines the global too, and says it is not native.
    vi.stubGlobal('Capacitor', { isNativePlatform: () => false, getPlatform: () => 'web' });
    expect(realisticWorldNotice(offline)).toMatch(/not kept on this device/);
    vi.unstubAllGlobals();
    expect(realisticWorldNotice(offline)).toMatch(/not kept on this device/);
  });
});

describe('what a rider who chose the realistic world is told before a ride — #475', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('says in a browser that it is not kept for offline use, and what happens then', () => {
    const said = realisticWorldChosenText(false);
    expect(said).toMatch(/not kept on this device for use offline/);
    expect(said).toMatch(/standard world instead and the ride screen says so/);
  });

  it('says nothing about the network in the shell, where the set ships in the APK', () => {
    const said = realisticWorldChosenText(true);
    expect(said).not.toMatch(/offline|network|not kept/);
    expect(said).toMatch(/standard world instead and the ride screen says so/);
  });

  it('asks the shell question the way this client does — the Capacitor global', () => {
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'android' });
    expect(realisticWorldChosenText()).toBe(realisticWorldChosenText(true));
    vi.unstubAllGlobals();
    expect(realisticWorldChosenText()).toBe(realisticWorldChosenText(false));
  });
});
