// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The two ways #4668 makes a roadside model that are not a collapse
 * (`blender/process_roadside_model.py`): a round piece as a body of
 * revolution measured off the scan, and an assembled piece as the boxes its
 * objects fill. Held here:
 *
 * - each new model's source, licence and files are the lock's, and its
 *   recipe's arguments are what its row in `sources.ts`
 *   §`ROADSIDE_MODEL_SOURCES` says;
 * - **every model made before #4668 is asked for exactly as it was** — an
 *   object and a number of triangles, nothing else — which is why each is
 *   reproduced byte for byte by the changed script;
 * - what a record SAYS was done names the numbers the script does it with.
 *
 * What the committed files are is `src/game/realistic-roadside.test.ts`
 * §"the street furniture's looks".
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  REALISTIC_ROADSIDE_MODEL_NAMES,
  REALISTIC_ROADSIDE_MODELS,
  type RoadsideModel,
} from '../../src/game/realistic-assets';
import { REALISTIC_TRIANGLES } from '../../src/game/realistic-budget';
import { OUTPUTS, ROADSIDE_MODEL_SOURCES, ROADSIDE_SCRIPT, type OutputSpec } from './sources';

const HERE = dirname(fileURLToPath(import.meta.url));
const script = readFileSync(join(HERE, ROADSIDE_SCRIPT), 'utf8');
const lock = JSON.parse(readFileSync(join(HERE, 'inputs.lock.json'), 'utf8')) as {
  readonly sources: readonly {
    readonly id: string;
    readonly licence: string;
    readonly licencePage: string;
    readonly files: readonly { readonly path: string }[];
  }[];
};

/** A model's output, by the file the game loads. */
function outputOf(model: RoadsideModel): OutputSpec {
  const output = OUTPUTS.find((each) => each.file === REALISTIC_ROADSIDE_MODELS[model]);
  if (output === undefined) throw new Error(`${model}: no output`);
  return output;
}

/** A recipe's arguments, where it is Blender's. */
function argsOf(model: RoadsideModel): readonly string[] {
  const { recipe } = outputOf(model);
  if (recipe.how !== 'blender') throw new Error(`${model}: not made by Blender`);
  expect(recipe.script).toBe(ROADSIDE_SCRIPT);
  return recipe.args;
}

/** A constant the script names, as the number it gives it. */
function constant(name: string): number {
  const found = new RegExp(`^${name} = ([0-9.]+)$`, 'm').exec(script);
  if (found === null) throw new Error(`${name}: not a constant of ${ROADSIDE_SCRIPT}`);
  return Number(found[1]);
}

const BEFORE: readonly RoadsideModel[] = ['lamp', 'barrier', 'bag', 'tyre'];

describe('more street furniture, found and then made again — #4668', () => {
  it('names the two new models, each Poly Haven’s under CC0 with its glTF in the lock', () => {
    expect(REALISTIC_ROADSIDE_MODEL_NAMES).toEqual([...BEFORE, 'bench', 'can']);
    for (const [model, id] of [
      ['bench', 'modular_street_seating'],
      ['can', 'metal_trash_can'],
    ] as const) {
      expect(ROADSIDE_MODEL_SOURCES[model].id).toBe(id);
      expect(outputOf(model).from).toBe(id);
      const locked = lock.sources.filter((source) => source.id === id);
      expect(locked).toHaveLength(1);
      expect(locked[0]?.licence).toBe('CC0-1.0');
      expect(locked[0]?.licencePage).toBe(`https://polyhaven.com/a/${id}`);
      expect(locked[0]?.files.map((file) => file.path)).toContain(`${id}_1k.gltf`);
    }
  });

  it('asks for every model made before exactly as it was: an object and its triangles', () => {
    for (const model of BEFORE) {
      const { id, triangles } = ROADSIDE_MODEL_SOURCES[model];
      expect(argsOf(model), model).toEqual([id, String(triangles)]);
      expect(outputOf(model).modified, model).toMatch(/^collapse-decimated to about \d+ triangles/);
    }
    // And the script still takes that line: its new arguments are after it, and optional.
    expect(script).toContain('<object>[+<object>...] <target-tris> \\');
    expect(script).toContain('[lathe <sides> <rings> | boxes]');
    expect(script).toContain('if LATHE is None and triangles(model) > TARGET_TRIS:');
    // Several objects are one piece only as boxes: a collapse is of the one object it always was.
    expect(script).toContain('if len(keep) != 1:');
  });

  it('makes the bench of nine of the scan’s objects, a box each, inside a bench’s triangles', () => {
    const source = ROADSIDE_MODEL_SOURCES.bench;
    expect(source.boxes).toBe(true);
    expect(source.objects).toHaveLength(9);
    expect(new Set(source.objects).size).toBe(9);
    expect(argsOf('bench')).toEqual([(source.objects ?? []).join('+'), '108', 'boxes']);
    // Twelve triangles a box: what the planks bench is, and no more.
    expect(9 * 12).toBe(source.triangles);
    expect(source.triangles).toBeLessThanOrEqual(REALISTIC_TRIANGLES.roadside);
    const words = outputOf('bench').modified;
    expect(words).toMatch(/^not collapsed but made again from 9 of the scan's objects \(seat, /);
    for (const object of source.objects ?? []) expect(words).toContain(object);
    expect(words).toContain('twelve triangles');
    expect(words).toContain(`the ${String(constant('LATHE_NEAREST'))} vertices of its own object`);
    // The script does not collapse it, and refuses more than it was asked for.
    expect(script).toContain('BOXES = len(args) == 6 and args[5] == "boxes"');
    expect(script).toContain('if triangles(model) > TARGET_TRIS and (LATHE is not None or BOXES):');
  });

  it('makes the can a body of revolution of the sides and rings its row asks, inside a bin’s triangles', () => {
    const source = ROADSIDE_MODEL_SOURCES.can;
    expect(source.lathe).toEqual({ sides: 8, rings: 4 });
    expect(argsOf('can')).toEqual(['metal_trash_can', '64', 'lathe', '8', '4']);
    // Three bands of two triangles a side, and a fan over the top.
    const made = (4 - 1) * 8 * 2 + 8;
    expect(made).toBeLessThanOrEqual(source.triangles);
    expect(source.triangles).toBe(64);
    const words = outputOf('can').modified;
    expect(words).toMatch(
      /^not collapsed but measured and made again as a body of revolution of 8 sides and 4 rings/,
    );
    // The record's numbers are the script's.
    expect(words).toContain(`${String(constant('LATHE_SLICES'))} slices`);
    expect(words).toContain(`${String(constant('LATHE_SECTORS'))} sectors`);
    expect(words).toContain(`the ${String(constant('LATHE_NEAREST'))} scan vertices nearest it`);
    expect(words).toContain(
      `edges past ${String(constant('LATHE_SHARP_DEGREES'))} degrees creased`,
    );
    // CONTROL: a collapsed model's record says 40, the script's other crease.
    expect(outputOf('lamp').modified).toContain(
      `edges past ${String(constant('SHARP_DEGREES'))} degrees creased`,
    );
  });
});
