// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The scenery plan — #3252: which tree and bush a setting grows, how big and
 * how built each stands, how a rock sits and which boundary a setting gets.
 * The settings here are synthetic: a word handed to the plan, and
 * `footprint-fixtures-testing.ts` §`countrysideFixture`'s rectangles of
 * arithmetic read back through `scatterAt`, the path a frame takes.
 */

import { describe, expect, it } from 'vitest';

import { countrysideFixture } from './footprint-fixtures-testing';
import { GROWN_SPECIES } from './grown-trees';
import { FOLIAGE_TINT, instanceTint } from './instance-tint';
import { landClassMask } from './land-class';
import { realisticVegetation, type RealisticTrees } from './realistic-assets';
import { northRoute } from './route-fixtures-testing';
import { scatterAt, scatterSeed, SCATTER_VARIANT_SLOTS, type ScatterItem } from './scatter';
import {
  AGE_SCALE,
  AGE_SCALE_HIGHEST,
  ageScale,
  BOUNDARY_PLAN,
  boundaryFor,
  BUILD_BOUND,
  DRAWN_SCALE_HIGHEST,
  drawnScale,
  FENCE_VARIANTS,
  fenceFoldOf,
  hedgeFoldOf,
  fenceVariantOf,
  instanceBuild,
  instanceLean,
  isPlantedShape,
  LEAN_BOUND_RADIANS,
  LEANING_SETTINGS,
  leanShift,
  PLAN_SLOTS,
  regionalVariant,
  ROCK_PLAN,
  ROCK_SEAT,
  ROCK_SEATS,
  ROCK_SHAPES_A_SETTING,
  rockSeat,
  SCENERY_PLAN,
  SCENERY_SETTINGS,
  SCENERY_SPECIES,
  shapeNameFor,
  slotTable,
  speciesIn,
  speciesOfShape,
  BOREAL_LATITUDE_DEGREES,
  turnsInAutumnShape,
  type PlannedKind,
  type ScenerySetting,
} from './scenery-plan';
import { corridorOrigin } from './terrain';

const PLANTED = ['tree-broadleaf', 'tree-conifer', 'shrub'] as const;
const TREES = ['tree-broadleaf', 'tree-conifer'] as const;

/** Every species a list of settings grows of some kinds, each once. */
function grownIn(
  settings: readonly ScenerySetting[],
  kinds: readonly (typeof PLANTED)[number][],
): readonly string[] {
  return [
    ...new Set(
      settings.flatMap((setting) =>
        kinds.flatMap((kind) => speciesIn(setting, kind).map((species) => species.id)),
      ),
    ),
  ].sort();
}

describe('what a setting grows — #3252', () => {
  it('draws at least six kinds of tree and three kinds of bush over the settings', () => {
    // #4640: seven, every one a committed tree — a maple, a birch, a pine and
    // a street tree beside the oak, the hornbeam and the fir.
    expect(grownIn(SCENERY_SETTINGS, TREES)).toEqual([
      'birch',
      'fir',
      'hornbeam',
      'maple',
      'oak',
      'pine',
      'plane',
    ]);
    // #4669: and four more bushes, one of each habit.
    expect(grownIn(SCENERY_SETTINGS, ['shrub'])).toEqual([
      'fern',
      'flowering-bush',
      'laurel',
      'round-bush',
      'scrub',
      'thorn',
      'upright-bush',
    ]);
  });

  it('chooses them BY the setting: a park is not a hedgerow and neither is the forest', () => {
    const trees = (setting: ScenerySetting): readonly string[] => grownIn([setting], TREES);
    expect(trees('wild')).toEqual(['fir', 'hornbeam', 'oak']);
    expect(trees('wood')).toEqual(trees('wild'));
    expect(trees('park')).toEqual(['maple', 'oak', 'pine', 'plane']);
    expect(trees('hedgerow')).toEqual(['fir', 'maple', 'oak', 'pine']);
    expect(trees('pasture')).toEqual(['birch', 'oak', 'pine']);
    expect(trees('wood-edge')).toEqual(['birch', 'fir', 'hornbeam', 'pine']);
    expect(trees('open')).toEqual(['birch', 'fir', 'maple', 'oak', 'pine']);
    expect(trees('garden')).toEqual(['birch', 'hornbeam', 'maple', 'oak', 'pine']);
    // What stands most in each: a slot in two or more is its setting's tree.
    const most = (setting: ScenerySetting, kind: (typeof PLANTED)[number]): string => {
      const counts = new Map<string, number>();
      for (const shape of SCENERY_PLAN[setting][kind]) {
        const id = speciesOfShape(shape)?.id ?? '';
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
    };
    expect(most('park', 'tree-broadleaf')).toBe('maple');
    expect(most('hedgerow', 'tree-broadleaf')).toBe('maple');
    expect(most('pasture', 'tree-broadleaf')).toBe('oak');
    expect(most('wood-edge', 'tree-broadleaf')).toBe('birch');
    // #4640, the owner's ruling: the street tree on streets, and nothing else there.
    expect(trees('street').filter((id) => id !== 'pine')).toEqual(['plane']);
    expect(most('park', 'shrub')).toBe('laurel');
    expect(most('hedgerow', 'shrub')).toBe('thorn');
    expect(most('wild', 'shrub')).toBe('scrub');
  });

  it('leaves the world with no map exactly as it was: each slot the shape variant % count drew', () => {
    const committed = realisticVegetation('generated');
    // #4669: the shrubs and the rock that were all there was until then —
    // the first two and the first of what is committed now.
    // #4640: and the four broadleaves and two firs that were all there were
    // until then — the same names, in the same slots, the first committed.
    const before = {
      'tree-broadleaf': [
        'generated_oak_a',
        'generated_hornbeam_a',
        'generated_oak_c',
        'generated_hornbeam_c',
      ],
      'tree-conifer': ['generated_fir_a', 'generated_fir_b'],
      shrub: ['shrub_02_a', 'shrub_02_c'],
      rock: ['boulder_01'],
    };
    for (const kind of TREES) {
      expect(committed[kind].slice(0, before[kind].length).map((model) => model.name)).toEqual(
        before[kind],
      );
    }
    expect(committed.shrub.slice(0, 2).map((model) => model.name)).toEqual(before.shrub);
    expect(committed.rock.slice(0, 1).map((model) => model.name)).toEqual(before.rock);
    for (const kind of [...PLANTED, 'rock'] as const) {
      const models = before[kind];
      for (let slot = 0; slot < SCATTER_VARIANT_SLOTS; slot += 1) {
        const was = models[slot % models.length];
        expect(shapeNameFor(kind, undefined, slot), `${kind} ${String(slot)}`).toBe(was);
        expect(shapeNameFor(kind, 'wild', slot)).toBe(was);
      }
    }
    expect(PLAN_SLOTS).toBe(SCATTER_VARIANT_SLOTS);
  });

  it('names no more shapes of a kind in any setting than the world with no map draws', () => {
    for (const kind of PLANTED) {
      const wild = new Set(SCENERY_PLAN.wild[kind]).size;
      for (const setting of SCENERY_SETTINGS) {
        expect(new Set(SCENERY_PLAN[setting][kind]).size, `${setting} ${kind}`).toBeLessThanOrEqual(
          wild,
        );
      }
    }
  });

  it('names only shapes that exist: a committed model, or a species grown in code', () => {
    const committed = new Set(
      Object.values(realisticVegetation('generated')).flatMap((models) =>
        models.map((model) => model.name),
      ),
    );
    const grown = new Set(GROWN_SPECIES.map((species) => species.id));
    const named = new Set<string>();
    for (const setting of SCENERY_SETTINGS) {
      for (const kind of PLANTED) {
        for (const shape of SCENERY_PLAN[setting][kind]) {
          named.add(shape);
          const species = speciesOfShape(shape);
          expect(species?.kind, shape).toBe(kind);
          expect(species?.making === 'grown' ? grown.has(shape) : committed.has(shape), shape).toBe(
            true,
          );
        }
      }
    }
    // And nothing is listed that no setting draws.
    for (const species of SCENERY_SPECIES) {
      for (const shape of species.shapes) expect(named.has(shape), shape).toBe(true);
    }
    // #4640: the four grown TREES are planted nowhere, which is what keeps a
    // load from growing them; the two grown bushes are planted still.
    expect([...grown].filter((shape) => !isPlantedShape(shape)).sort()).toEqual([
      'grown_field_maple',
      'grown_lime',
      'grown_poplar',
      'grown_spruce',
    ]);
    for (const shape of named) expect(isPlantedShape(shape), shape).toBe(true);
    expect(isPlantedShape('boulder_01')).toBe(true);
    expect(isPlantedShape('generated_oak_z')).toBe(false);
    // A grown TREE is hosted by a committed tree of its own kind: its far band is that tree's mesh.
    for (const species of GROWN_SPECIES) {
      if (species.kind === 'shrub') continue;
      expect(
        committed.has(species.host) && speciesOfShape(species.host)?.kind === species.kind,
        species.id,
      ).toBe(true);
    }
  });

  it('folds a variant into the slots, and a variant that is no integer into the first', () => {
    expect(shapeNameFor('tree-broadleaf', 'park', 6)).toBe(
      shapeNameFor('tree-broadleaf', 'park', 0),
    );
    expect(shapeNameFor('tree-broadleaf', 'park', -1)).toBe(
      shapeNameFor('tree-broadleaf', 'park', 5),
    );
    expect(shapeNameFor('tree-broadleaf', 'park', Number.NaN)).toBe(
      shapeNameFor('tree-broadleaf', 'park', 0),
    );
    // #4669: a rock is planned by its setting too, and folded the same way.
    expect(shapeNameFor('rock', 'park', 3)).toBe('rock_field_block');
    expect(shapeNameFor('rock', 'park', 9)).toBe(shapeNameFor('rock', 'park', 3));
    expect(shapeNameFor('rock', undefined, 3)).toBe('boulder_01');
  });
});

describe('seven kinds of committed tree, three shapes of each — #4640', () => {
  const trees = SCENERY_SPECIES.filter((species) => species.kind !== 'shrub');
  const shapesOf = (setting: ScenerySetting, kind: (typeof TREES)[number]): readonly string[] => [
    ...new Set(SCENERY_PLAN[setting][kind]),
  ];

  it('lists a maple, a birch, a pine and a street tree beside the three there were, every one committed', () => {
    expect(trees.map((species) => species.id).sort()).toEqual([
      'birch',
      'fir',
      'hornbeam',
      'maple',
      'oak',
      'pine',
      'plane',
    ]);
    for (const species of trees) expect(species.making, species.id).toBe('committed');
    expect(
      trees.filter((species) => species.kind === 'tree-conifer').map((each) => each.id),
    ).toEqual(['fir', 'pine']);
  });

  it('has three shapes of each kind, and each is a committed model of that kind', () => {
    const committed = realisticVegetation('generated');
    for (const species of trees) {
      expect(species.shapes, species.id).toHaveLength(3);
      expect(new Set(species.shapes).size, species.id).toBe(3);
      const models = committed[species.kind].map((model) => model.name);
      for (const shape of species.shapes) expect(models, shape).toContain(shape);
    }
    // And no committed tree is one the plan does not know.
    for (const kind of TREES) {
      for (const model of committed[kind]) {
        expect(speciesOfShape(model.name)?.kind, model.name).toBe(kind);
      }
    }
  });

  it('plants every one of the twenty-one shapes in some mapped setting', () => {
    const mapped = SCENERY_SETTINGS.filter((setting) => setting !== 'wild');
    const named = new Set(
      mapped.flatMap((setting) => TREES.flatMap((kind) => shapesOf(setting, kind))),
    );
    const all = trees.flatMap((species) => species.shapes);
    expect(all).toHaveLength(21);
    for (const shape of all) expect(named.has(shape), shape).toBe(true);
  });

  it('stands a kind’s three shapes together where the kind is the setting’s own, so neighbours differ', () => {
    const own = [
      ['hedgerow', 'maple'],
      ['pasture', 'oak'],
      ['wood-edge', 'birch'],
      ['street', 'plane'],
    ] as const;
    for (const [setting, id] of own) {
      const species = trees.find((each) => each.id === id);
      const there = shapesOf(setting, 'tree-broadleaf');
      for (const shape of species?.shapes ?? ['none']) {
        expect(there, `${setting} ${shape}`).toContain(shape);
      }
    }
    // And no setting plants one shape in two slots running: two trees side by
    // side with neighbouring variants are two shapes.
    for (const setting of SCENERY_SETTINGS) {
      for (const kind of TREES) {
        const table = SCENERY_PLAN[setting][kind];
        for (let slot = 0; slot < PLAN_SLOTS; slot += 1) {
          expect(table[slot], `${setting} ${kind} ${String(slot)}`).not.toBe(
            table[(slot + 1) % PLAN_SLOTS],
          );
        }
      }
    }
  });

  it('draws no more shapes in any setting than the world with no map: four broadleaves, two conifers', () => {
    expect(shapesOf('wild', 'tree-broadleaf')).toHaveLength(4);
    expect(shapesOf('wild', 'tree-conifer')).toHaveLength(2);
    for (const setting of SCENERY_SETTINGS) {
      expect(shapesOf(setting, 'tree-broadleaf').length, setting).toBeLessThanOrEqual(4);
      expect(shapesOf(setting, 'tree-conifer').length, setting).toBe(2);
    }
  });
});

describe('more bushes and rocks, by the ground they stand on — #4669', () => {
  const NEW_BUSHES = {
    'round-bush': 'othonna_cerarioides_g',
    'upright-bush': 'othonna_cerarioides_d',
    fern: 'fern_02_b',
    'flowering-bush': 'didelta_spinosa_small',
  } as const;
  const NEW_ROCKS = [
    'rock_moss_slab',
    'rock_moss_block',
    'rock_field_low',
    'rock_field_block',
    'rock_stone_group',
  ] as const;
  const rocksOf = (setting: ScenerySetting): string[] => [...new Set(ROCK_PLAN[setting])].sort();
  const bushesOf = (setting: ScenerySetting): string[] => grownIn([setting], ['shrub']) as string[];

  it('grows four more bushes, each a committed model of its own and each somewhere', () => {
    const committed = realisticVegetation('generated').shrub.map((model) => model.name);
    for (const [id, shape] of Object.entries(NEW_BUSHES)) {
      const species = SCENERY_SPECIES.find((each) => each.id === id);
      expect(species?.kind, id).toBe('shrub');
      expect(species?.making, id).toBe('committed');
      expect(species?.shapes, id).toEqual([shape]);
      expect(committed, id).toContain(shape);
    }
    expect(committed).toHaveLength(6);
    // By the setting: ferns under trees, a flowering bush in a park, a round
    // one in open country and a hedge, an upright one in pasture.
    expect(bushesOf('wood')).toEqual(['fern', 'scrub']);
    expect(bushesOf('wood-edge')).toEqual(['fern', 'thorn']);
    expect(bushesOf('open')).toEqual(['round-bush', 'thorn']);
    expect(bushesOf('hedgerow')).toEqual(['round-bush', 'thorn']);
    expect(bushesOf('pasture')).toEqual(['thorn', 'upright-bush']);
    expect(bushesOf('park')).toEqual(['flowering-bush', 'laurel']);
    // A street's and a garden's are #4385's, sized to those two shapes.
    expect(bushesOf('street')).toEqual(['laurel', 'thorn']);
    expect(bushesOf('garden')).toEqual(['laurel', 'thorn']);
    expect(bushesOf('wild')).toEqual(['scrub']);
  });

  it('draws five more rocks, each a committed model and each somewhere, and names no other', () => {
    const committed = realisticVegetation('generated').rock.map((model) => model.name);
    expect(committed).toEqual(['boulder_01', ...NEW_ROCKS]);
    const named = new Set(SCENERY_SETTINGS.flatMap((setting) => ROCK_PLAN[setting]));
    expect([...named].sort()).toEqual([...committed].sort());
    for (const setting of SCENERY_SETTINGS) expect(ROCK_PLAN[setting]).toHaveLength(PLAN_SLOTS);
  });

  it('matches a rock to its ground: moss in a wood, grey stones on farmland, the boulder alone with no map', () => {
    expect(rocksOf('wood')).toEqual(['rock_moss_block', 'rock_moss_slab']);
    expect(rocksOf('wood-edge')).toEqual(['rock_moss_block', 'rock_stone_group']);
    expect(rocksOf('pasture')).toEqual(['rock_field_low', 'rock_stone_group']);
    expect(rocksOf('hedgerow')).toEqual(['rock_field_low', 'rock_stone_group']);
    expect(rocksOf('open')).toEqual(['boulder_01', 'rock_field_block']);
    expect(rocksOf('wild')).toEqual(['boulder_01']);
    // No mossy rock out of the trees, and no bare grey block under them.
    for (const setting of SCENERY_SETTINGS) {
      const mossy = rocksOf(setting).filter((name) => name.startsWith('rock_moss_'));
      if (setting !== 'wood' && setting !== 'wood-edge') expect(mossy, setting).toEqual([]);
    }
    expect(rocksOf('wood')).not.toContain('rock_field_block');
  });

  it('names at most two rocks a setting, one call more than the boulder, and `wild` none more', () => {
    expect(ROCK_SHAPES_A_SETTING).toBe(2);
    for (const setting of SCENERY_SETTINGS) {
      expect(rocksOf(setting).length, setting).toBeLessThanOrEqual(ROCK_SHAPES_A_SETTING);
    }
    expect(rocksOf('wild')).toHaveLength(1);
  });

  it('grows no tender bush in the boreal belt: a wood’s fern is its scrub and a park’s flowering bush its laurel', () => {
    const north = BOREAL_LATITUDE_DEGREES + 1;
    const tender = (shape: string): boolean => speciesOfShape(shape)?.tender === true;
    expect(tender('fern_02_b') && tender('didelta_spinosa_small')).toBe(true);
    expect(tender('othonna_cerarioides_g') || tender('othonna_cerarioides_d')).toBe(false);
    let moved = 0;
    for (const setting of SCENERY_SETTINGS) {
      for (let variant = 0; variant < PLAN_SLOTS; variant += 1) {
        const own = shapeNameFor('shrub', setting, variant);
        const there = shapeNameFor(
          'shrub',
          setting,
          regionalVariant('shrub', setting, variant, north),
        );
        expect(tender(there), `${setting} ${String(variant)}`).toBe(false);
        // A hardy bush is itself, and south of the belt every bush is.
        if (!tender(own)) expect(there).toBe(own);
        else moved += 1;
        expect(regionalVariant('shrub', setting, variant, north - 2)).toBe(variant);
        // Either hemisphere.
        expect(regionalVariant('shrub', setting, variant, -north)).toBe(
          regionalVariant('shrub', setting, variant, north),
        );
      }
    }
    // Non-vacuity: three slots of a wood, two of a wood's edge and two of a park.
    expect(moved).toBe(7);
    expect(shapeNameFor('shrub', 'wood', regionalVariant('shrub', 'wood', 0, north))).toBe(
      'shrub_02_a',
    );
    expect(shapeNameFor('shrub', 'park', regionalVariant('shrub', 'park', 1, north))).toBe(
      'grown_laurel',
    );
    // With no map there is no setting, and nothing moves.
    expect(regionalVariant('shrub', undefined, 1, north)).toBe(1);
    expect(regionalVariant('rock', 'wood', 1, north)).toBe(1);
  });

  it('turns the bushes that shed their leaves in autumn, and no evergreen, tree or rock by this rule', () => {
    // #4886: the hawthorn too, whose leaves fall as every broadleaf's do.
    expect(['fern_02_b', 'didelta_spinosa_small', 'grown_thorn'].map(turnsInAutumnShape)).toEqual([
      true,
      true,
      true,
    ]);
    for (const shape of [
      'othonna_cerarioides_g',
      'othonna_cerarioides_d',
      'shrub_02_a',
      'shrub_02_c',
      'grown_laurel',
      'generated_oak_a',
      'boulder_01',
      'rock_moss_slab',
      'no-such-shape',
    ]) {
      expect(turnsInAutumnShape(shape), shape).toBe(false);
    }
  });
});

describe('a tree and a bush lean a little — #4669', () => {
  const scratch = (): { tilt: number; azimuth: number } => ({ tilt: 0, azimuth: 0 });
  const standing = (
    kind: string,
    setting: ScenerySetting | undefined,
    place: number,
  ): { kind: string; x: number; z: number; setting?: ScenerySetting } => ({
    kind,
    x: place * 4.3 + 1.7,
    z: place * 9.1 - 3,
    ...(setting === undefined ? {} : { setting }),
  });

  it('leans each by up to its kind’s bound, about an axis of its own, the same every time', () => {
    expect(LEAN_BOUND_RADIANS['tree-broadleaf']).toBeCloseTo((3 * Math.PI) / 180, 12);
    expect(LEAN_BOUND_RADIANS['tree-conifer']).toBeCloseTo((2 * Math.PI) / 180, 12);
    expect(LEAN_BOUND_RADIANS.shrub).toBeCloseTo((5 * Math.PI) / 180, 12);
    for (const kind of PLANTED) {
      const leans = Array.from({ length: 300 }, (_, place) => ({
        ...instanceLean(standing(kind, 'pasture', place), scratch()),
      }));
      for (const lean of leans) {
        expect(lean.tilt).toBeGreaterThanOrEqual(0);
        expect(lean.tilt).toBeLessThanOrEqual(LEAN_BOUND_RADIANS[kind]);
        expect(lean.azimuth).toBeGreaterThanOrEqual(0);
        expect(lean.azimuth).toBeLessThan(Math.PI * 2);
      }
      // No two alike, the whole bound used, and every way round.
      expect(new Set(leans.map((lean) => lean.tilt.toFixed(6))).size).toBeGreaterThan(290);
      expect(Math.max(...leans.map((lean) => lean.tilt))).toBeGreaterThan(
        LEAN_BOUND_RADIANS[kind] * 0.95,
      );
      const quarters = new Set(leans.map((lean) => Math.floor(lean.azimuth / (Math.PI / 2))));
      expect([...quarters].sort()).toEqual([0, 1, 2, 3]);
      // The same route always looks the same.
      expect({ ...instanceLean(standing(kind, 'pasture', 7), scratch()) }).toEqual(leans[7]);
    }
  });

  it('leans by where it stands and not by its setting or its kind’s slot, on a stream of its own', () => {
    const park = { ...instanceLean(standing('tree-broadleaf', 'park', 11), scratch()) };
    const wood = { ...instanceLean(standing('tree-broadleaf', 'wood', 11), scratch()) };
    expect(park).toEqual(wood);
    // Not the build's hash nor the rock's seat: a tall tree is not always a leaning one.
    const place = standing('tree-broadleaf', 'park', 11);
    const seat = rockSeat(place.x, place.z, { sink: 0, tilt: 0, azimuth: 0 });
    expect(park.azimuth).not.toBeCloseTo(seat.azimuth, 6);
  });

  it('CONTROL: stands plumb with no map, on a street and in a garden, and a rock, a post and a house always', () => {
    expect([...LEANING_SETTINGS].sort()).toEqual([
      'hedgerow',
      'open',
      'park',
      'pasture',
      'wood',
      'wood-edge',
    ]);
    for (let place = 0; place < 50; place += 1) {
      for (const kind of PLANTED) {
        for (const setting of [undefined, 'wild', 'street', 'garden'] as const) {
          expect(instanceLean(standing(kind, setting, place), scratch()).tilt).toBe(0);
          expect(leanShift(standing(kind, setting, place), 7)).toBe(0);
        }
      }
      for (const kind of ['rock', 'post', 'building', 'fence']) {
        expect(instanceLean(standing(kind, 'park', place), scratch()).tilt).toBe(0);
      }
    }
  });

  it('says how far its top moves, which is what a guard adds: under 0.4 m for the tallest tree', () => {
    const tree = standing('tree-broadleaf', 'park', 3);
    const lean = instanceLean(tree, scratch());
    expect(lean.tilt).toBeGreaterThan(0);
    expect(leanShift(tree, 6)).toBeCloseTo(Math.sin(lean.tilt) * 6, 12);
    expect(leanShift(tree, 0)).toBe(0);
    expect(leanShift(tree, -2)).toBe(0);
    // The tallest drawn: a broadleaf 4.5 m to its reach's top at the largest drawn scale.
    expect(Math.sin(LEAN_BOUND_RADIANS['tree-broadleaf']) * 4.5 * DRAWN_SCALE_HIGHEST).toBeLessThan(
      0.4,
    );
  });
});

describe('a setting’s table over the shapes a world holds — #3252', () => {
  const names = (kind: PlannedKind, trees: RealisticTrees): string[] => [
    ...realisticVegetation(trees)[kind].map((model) => model.name),
    ...GROWN_SPECIES.filter((species) => species.kind === kind).map((species) => species.id),
  ];

  it('is each slot’s index among the world’s shapes', () => {
    const shapes = names('tree-broadleaf', 'generated');
    const table = slotTable('tree-broadleaf', 'park', shapes) ?? [];
    expect(table).toHaveLength(PLAN_SLOTS);
    expect(table.map((index) => shapes[index])).toEqual([...SCENERY_PLAN.park['tree-broadleaf']]);
    expect(slotTable('tree-broadleaf', 'wild', shapes)).toEqual([0, 1, 2, 3, 0, 1]);
  });

  it('is nothing for a world without a shape it names, which then folds the variant as before', () => {
    // The scanned firs host no grown species: every table names a shape they
    // lack. (The firs, since #1293 left no set with a scanned broadleaf.)
    const scans = names('tree-conifer', 'scanned-conifers');
    for (const setting of SCENERY_SETTINGS) {
      expect(slotTable('tree-conifer', setting, scans), setting).toBeUndefined();
    }
    const without = names('tree-broadleaf', 'generated').filter(
      (name) => name !== 'generated_plane_b',
    );
    expect(slotTable('tree-broadleaf', 'park', without)).toBeUndefined();
    expect(slotTable('tree-broadleaf', 'hedgerow', without)).toBeDefined();
  });
});

describe('seeded size and build: the same seed is the same scene — #3252, #621', () => {
  /** A row of a park's limes, 8 m apart, all one variant at one scale. */
  const row = Array.from({ length: 16 }, (_, index) => ({ x: 6.5, z: 100 + index * 8 }));

  it('gives the same place the same size, build and tint every time it is asked', () => {
    for (const { x, z } of row) {
      const again = ageScale('park', 'generated_maple_b', x, z);
      expect(ageScale('park', 'generated_maple_b', x, z)).toBe(again);
      expect(instanceBuild('park', x, z, { height: 0, girth: 0 })).toEqual(
        instanceBuild('park', x, z, { height: 0, girth: 0 }),
      );
      expect(instanceTint(x, z, FOLIAGE_TINT)).toEqual(instanceTint(x, z, FOLIAGE_TINT));
    }
  });

  it('makes a row of one tree a row of different trees: no two alike in size, build and tint', () => {
    const drawn = row.map(({ x, z }) => {
      const build = instanceBuild('park', x, z, { height: 0, girth: 0 });
      const tint = instanceTint(x, z, FOLIAGE_TINT);
      return [
        ageScale('park', 'generated_maple_b', x, z).toFixed(4),
        build.height.toFixed(4),
        build.girth.toFixed(4),
        tint.hueDegrees.toFixed(3),
        tint.brightness.toFixed(3),
      ].join(' ');
    });
    expect(new Set(drawn).size).toBe(row.length);
    // And each part varies on its own: sizes, heights and girths all spread.
    for (const part of [0, 1, 2]) {
      expect(new Set(drawn.map((each) => each.split(' ')[part])).size).toBeGreaterThan(12);
    }
  });

  it('keeps a size inside its species’ range for the setting, and uses the range', () => {
    const range = AGE_SCALE.park?.['maple'] ?? [0, 0];
    const sizes = Array.from({ length: 400 }, (_, index) =>
      ageScale('park', 'generated_maple_b', index * 3.7, index * 11.3),
    );
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(range[0]);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(range[1]);
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeGreaterThan(0.9 * (range[1] - range[0]));
    // A lone field oak is bigger than a hedgerow's maple, whatever the place.
    expect(AGE_SCALE.pasture?.['oak']?.[0]).toBeGreaterThan(
      AGE_SCALE.hedgerow?.['maple']?.[1] ?? 9,
    );
  });

  it('never sizes a tree past the figure the clearances were judged at', () => {
    for (const ranges of Object.values(AGE_SCALE)) {
      for (const [lowest, highest] of Object.values(ranges)) {
        expect(lowest).toBeGreaterThan(0.5);
        expect(lowest).toBeLessThanOrEqual(highest);
        expect(highest).toBeLessThanOrEqual(AGE_SCALE_HIGHEST);
      }
    }
  });

  it('leaves the world with no map its size and build: 1, exactly', () => {
    for (const { x, z } of row) {
      expect(ageScale(undefined, 'generated_oak_a', x, z)).toBe(1);
      expect(ageScale('wild', 'generated_oak_a', x, z)).toBe(1);
      expect(ageScale('wood', 'generated_oak_a', x, z)).toBe(1);
      expect(instanceBuild(undefined, x, z, { height: 0, girth: 0 })).toEqual({
        height: 1,
        girth: 1,
      });
      expect(instanceBuild('wild', x, z, { height: 0, girth: 0 })).toEqual({ height: 1, girth: 1 });
    }
  });

  it('keeps a build inside its bound, each part from a stream of its own', () => {
    const builds = Array.from({ length: 400 }, (_, index) =>
      instanceBuild('hedgerow', index * 5.1, index * 2.3, { height: 0, girth: 0 }),
    );
    for (const { height, girth } of builds) {
      expect(Math.abs(height - 1)).toBeLessThanOrEqual(BUILD_BOUND.height);
      expect(Math.abs(girth - 1)).toBeLessThanOrEqual(BUILD_BOUND.girth);
    }
    const heights = builds.map((build) => build.height);
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(1.8 * BUILD_BOUND.height);
    // Not one number used twice: a tall one is not always a stout one.
    const together = builds.filter((build) => build.height > 1 === build.girth > 1).length;
    expect(together).toBeGreaterThan(120);
    expect(together).toBeLessThan(280);
  });
});

describe('a rock sits in the ground — #3252', () => {
  it('is sunk by a share of its height and tipped, the same every time, and no two alike', () => {
    const seats = Array.from({ length: 200 }, (_, index) =>
      rockSeat(index * 4.3, index * 9.1, { sink: 0, tilt: 0, azimuth: 0 }),
    );
    for (const seat of seats) {
      expect(seat.sink).toBeGreaterThanOrEqual(ROCK_SEAT.sink[0]);
      expect(seat.sink).toBeLessThanOrEqual(ROCK_SEAT.sink[1]);
      expect(seat.tilt).toBeGreaterThanOrEqual(0);
      expect(seat.tilt).toBeLessThanOrEqual(ROCK_SEAT.tiltRadians);
      expect(seat.azimuth).toBeGreaterThanOrEqual(0);
      expect(seat.azimuth).toBeLessThan(Math.PI * 2);
    }
    expect(ROCK_SEAT.sink[0]).toBeGreaterThan(0);
    expect(new Set(seats.map((seat) => seat.sink.toFixed(5))).size).toBeGreaterThan(190);
    expect(rockSeat(12, 34, { sink: 0, tilt: 0, azimuth: 0 })).toEqual(
      rockSeat(12, 34, { sink: 0, tilt: 0, azimuth: 0 }),
    );
  });

  it('seats a group of stones barely and all but level, a low stone less, and the others as before — #4669', () => {
    const seat = (shape?: string): { sink: number; tilt: number; azimuth: number } =>
      rockSeat(12, 34, { sink: 0, tilt: 0, azimuth: 0 }, shape);
    expect(Object.keys(ROCK_SEATS).sort()).toEqual(['rock_field_low', 'rock_stone_group']);
    for (const [shape, bound] of Object.entries(ROCK_SEATS)) {
      for (let place = 0; place < 200; place += 1) {
        const sat = rockSeat(place * 4.3, place * 9.1, { sink: 0, tilt: 0, azimuth: 0 }, shape);
        expect(sat.sink, shape).toBeGreaterThanOrEqual(bound.sink[0]);
        expect(sat.sink, shape).toBeLessThanOrEqual(bound.sink[1]);
        expect(sat.tilt, shape).toBeLessThanOrEqual(bound.tiltRadians);
      }
      // Shallower than any boulder sits, and flatter.
      expect(bound.sink[1], shape).toBeLessThanOrEqual(ROCK_SEAT.sink[0] + 0.07);
      expect(bound.tiltRadians, shape).toBeLessThan(ROCK_SEAT.tiltRadians);
      expect(bound.sink[0], shape).toBeGreaterThan(0);
    }
    const group = ROCK_SEATS['rock_stone_group'];
    // Its smallest stone is 0.3 of its largest: sunk a tenth of the tallest, none is buried.
    expect(group?.sink[1]).toBeLessThanOrEqual(0.1);
    expect(group?.tiltRadians).toBeCloseTo((3 * Math.PI) / 180, 12);
    expect(seat('rock_stone_group').sink).toBeLessThan(seat().sink);
    // The boulder, every other rock, and a rock asked of no shape: the seat it had.
    for (const shape of ['boulder_01', 'rock_moss_slab', 'rock_moss_block', 'rock_field_block']) {
      expect(seat(shape), shape).toEqual(seat());
    }
    // The same way round whatever it is: the hash is of where it stands.
    expect(seat('rock_stone_group').azimuth).toBe(seat().azimuth);
  });
});

describe('which boundary a setting gets — #3252', () => {
  it('walls high fields in stone, fences allotments in timber and screens a highway', () => {
    expect(boundaryFor('upland-field')).toBe('stone-wall');
    expect(boundaryFor('field')).toBe('hedge');
    expect(boundaryFor('field-by-wood')).toBe('post-and-rail');
    expect(boundaryFor('allotments')).toBe('timber-fence');
    expect(boundaryFor('works')).toBe('chain-link');
    expect(boundaryFor('highway')).toBe('noise-barrier');
  });

  it('hedges a mapped garden clipped, and every setting its own boundary — #3320', () => {
    expect(boundaryFor('garden')).toBe('clipped-hedge');
    expect(new Set(Object.values(BOUNDARY_PLAN)).size).toBe(7);
    expect(Object.keys(BOUNDARY_PLAN)).toHaveLength(7);
  });

  it('draws a clipped hedge as the hedge’s second shape, and every other hedge as its first — #3320', () => {
    expect(hedgeFoldOf({})).toBe(0);
    expect(hedgeFoldOf({ clipped: true })).toBe(1);
  });

  it('gives the built fences the fence’s second variant, and the chain-link the field fence’s', () => {
    expect([...FENCE_VARIANTS]).toEqual(['field', 'built']);
    expect(fenceVariantOf('post-and-rail')).toBe(0);
    expect(fenceVariantOf('chain-link')).toBe(0);
    expect(fenceVariantOf('timber-fence')).toBe(1);
    expect(fenceVariantOf('noise-barrier')).toBe(1);
    expect(fenceVariantOf('hedge')).toBe(0);
  });

  it('draws the chain-link and the barrier in their own vertices’ colours, and the others in planks', () => {
    expect(fenceFoldOf({})).toBe(0);
    expect(fenceFoldOf({ chainLink: true })).toBe(1);
    expect(fenceFoldOf({ boundary: 'timber-fence' })).toBe(0);
    expect(fenceFoldOf({ boundary: 'noise-barrier' })).toBe(1);
  });
});

describe('the setting a frame’s items carry, read off synthetic land — #3252', () => {
  const { profile, origin, corridor } = countrysideFixture();
  const land = landClassMask(corridor);
  const seed = scatterSeed(profile);
  const placed = (): readonly ScatterItem[] =>
    scatterAt(profile, origin, seed, 0, 3_000, { maxItems: 100_000, riderMetres: 1_500 }, land);
  const items = placed();
  const planted = items.filter((item) => item.kind !== 'post');

  it('says what each tree, shrub and rock stands on, by the land under it', () => {
    const seen = new Map<string, Set<string>>();
    for (const item of planted) {
      const cover = land.classAt(item.x, item.z);
      const settings = seen.get(cover) ?? new Set<string>();
      settings.add(item.setting ?? 'none');
      seen.set(cover, settings);
    }
    expect([...(seen.get('wood') ?? [])].sort()).toEqual(['wood', 'wood-edge']);
    expect([...(seen.get('farmland') ?? [])].sort()).toEqual(['hedgerow', 'pasture']);
    expect([...(seen.get('park') ?? [])]).toEqual(['park']);
    expect([...(seen.get('other') ?? [])]).toEqual(['open']);
  });

  it('so a mapped ride draws every species: the plan read through the items a frame holds', () => {
    const drawn = new Set(
      planted
        .filter((item) => item.kind !== 'rock')
        .map(
          (item) =>
            speciesOfShape(shapeNameFor(item.kind as PlannedKind, item.setting, item.variant))?.id,
        ),
    );
    for (const species of [
      'oak',
      'hornbeam',
      'maple',
      'birch',
      'plane',
      'pine',
      'thorn',
      'laurel',
    ]) {
      expect(drawn.has(species), species).toBe(true);
    }
  });

  it('is the same scene from the same seed, setting for setting', () => {
    expect(placed()).toEqual(items);
  });

  it('CONTROL: with no map there is no setting, and the items are the procedural world’s', () => {
    const road = northRoute(3_000, () => 10);
    const bare = scatterAt(road, corridorOrigin(road), scatterSeed(road), 0, 3_000, {
      maxItems: 100_000,
      riderMetres: 1_500,
    });
    expect(bare.length).toBeGreaterThan(50);
    // ⚠️ Since #3319 every natural item carries the key (`scatter.ts`, one
    // shape of object to the engine), `undefined` where nothing planted it.
    expect(bare.every((item) => item.setting === undefined)).toBe(true);
  });
});

describe('the ONE drawn size every guard and the renderer read — #3252’s review', () => {
  const at = (x: number, z: number, extra: object = {}) => ({
    kind: 'tree-broadleaf',
    x,
    z,
    scale: 1.2,
    variant: 0,
    ...extra,
  });

  it('is the scale, the species’ age there and the instance’s build, across and up', () => {
    const tree = at(6.5, 132, { setting: 'park' as const });
    const { across, up } = drawnScale(tree);
    const age = ageScale('park', 'generated_maple_b', 6.5, 132);
    const build = instanceBuild('park', 6.5, 132, { height: 0, girth: 0 });
    expect(across).toBeCloseTo(1.2 * age * build.girth, 12);
    expect(up).toBeCloseTo(1.2 * age * build.height, 12);
    expect(across).not.toBeCloseTo(up, 3);
    // The species is the slot's own: a park's second slot is a plane, older still.
    const plane = drawnScale(at(6.5, 132, { setting: 'park' as const, variant: 1 }));
    expect(plane.up).toBeCloseTo(
      1.2 * ageScale('park', 'generated_plane_b', 6.5, 132) * build.height,
      12,
    );
    expect(plane.up).toBeGreaterThan(up);
  });

  it('is the scale alone for an item with no setting, a structure and a post', () => {
    for (const item of [
      at(6.5, 132),
      at(6.5, 132, { kind: 'fence', setting: 'park' as const }),
      at(6.5, 132, { kind: 'post', setting: 'park' as const }),
    ]) {
      const { across, up } = drawnScale(item);
      expect([across, up]).toEqual([1.2, 1.2]);
    }
  });

  it('never passes the most a guard has to allow for', () => {
    expect(DRAWN_SCALE_HIGHEST).toBeCloseTo(1.5 * 1.1, 12);
    for (const setting of SCENERY_SETTINGS) {
      for (let slot = 0; slot < PLAN_SLOTS; slot += 1) {
        for (let place = 0; place < 60; place += 1) {
          for (const kind of ['tree-broadleaf', 'tree-conifer', 'shrub', 'rock']) {
            const { across, up } = drawnScale({
              kind,
              x: place * 7.3,
              z: place * 3.1,
              scale: 1,
              variant: slot,
              setting,
            });
            expect(Math.max(across, up)).toBeLessThanOrEqual(DRAWN_SCALE_HIGHEST);
            expect(Math.min(across, up)).toBeGreaterThan(0.7);
          }
        }
      }
    }
  });
});
