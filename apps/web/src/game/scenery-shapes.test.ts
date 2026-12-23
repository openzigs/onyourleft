// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What #3252's scenery is DRAWN as — read back off the belts a frame draws
 * with: the species a setting's item wears, its size and build, a grown
 * tree's far band in its host's own mesh, a rock set into the ground, the
 * drystone wall, and the timber fence and the noise barrier folded into the
 * field fence's one draw.
 *
 * ⚠️ No `three` is imported here, for `three-seam.test.ts`.
 */

import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { CAMERA_TARGET_AHEAD_METRES } from './camera';
import { GlslProgram } from './glsl-program-testing';
import {
  GROWN_BARK_NAMES,
  GROWN_LEAF_ATLAS,
  GROWN_WEAR,
  leafCellTransform,
  type GrownBark,
} from './grown-maps';
import { GROWN_SPECIES, growTree } from './grown-trees';
import { readGlb } from './model-bytes-testing';
import type { CameraPose } from './port';
import { REALISTIC_CHAIN_LINK, realisticVegetation } from './realistic-assets';
import {
  HARD_SWAP_TREE_LEVELS,
  REALISTIC_GROWN_TRIANGLES,
  REALISTIC_NEAR_MESHES,
  REALISTIC_TREE_LEVELS,
  REALISTIC_TRIANGLES,
} from './realistic-budget';
import { nearPyramid, shapeMeets } from './near-field';
import { chainLinkFacts } from './realistic-bytes-testing';
import type { ScatterItem } from './scatter';
import {
  SCENERY_PLAN,
  ageScale,
  drawnScale,
  fenceFoldOf,
  instanceBuild,
  instanceLean,
  isPlantedShape,
  LEAN_BOUND_RADIANS,
  leanShift,
  rockSeat,
  ROCK_SEAT,
  ROCK_SEATS,
} from './scenery-plan';
import { STRUCTURE_FOOTPRINTS } from './settlements';
import {
  builtFenceGeometry,
  CHAIN_LINK_FOLD_GLSL,
  CHAIN_LINK_PART_ATTRIBUTE,
  CHAIN_LINK_SHAPE_ATTRIBUTE,
  chainLinkFenceGeometry,
  GROWN_HOST_MATERIALS,
  drawnFarAs,
  grownShapeOf,
  IMPOSTOR_CORNER_GLSL,
  NOISE_BARRIER_METRES,
  prepareRealisticShape,
  RealisticStructureBelts,
  RealisticVegetationBelt,
  realisticStructureGeometry,
  ScatterBelt,
  sceneryFitMetres,
  STONE_WALL_COPES,
  stoneWallGeometry,
  treeCanBeSeen,
  type GrownMaps,
  type RealisticShape,
} from './three-renderer';
import { GARDEN_SHRUB_SCALE } from './town-trees';

const SHIPPED = fileURLToPath(new URL('../../public/realistic/', import.meta.url));

const POSE: CameraPose = {
  x: 0,
  y: 0,
  z: 0,
  headingX: 0,
  headingZ: 1,
  targetAheadMetres: CAMERA_TARGET_AHEAD_METRES,
  eyeRoadY: 0,
  targetRoadY: 0,
};

type Geometry = NonNullable<ReturnType<ScatterBelt['meshesOf']>[number]>['geometry'];

/** A geometry three built, taken off a belt so this file names no `three` type. */
function aGeometry(): Geometry {
  const mesh = new ScatterBelt(new Map()).meshesOf('rock')[0];
  if (mesh === undefined) throw new Error('no rock primitive');
  return mesh.geometry.clone();
}

const aTexture = (): never =>
  ({ image: { width: 512, height: 512 }, dispose: () => undefined }) as never;

/** A texture as far as {@link grownShapeOf} reads one: a thing to tell from another. */
interface MapLike {
  readonly image: { readonly width: number; readonly height: number };
}

const aMap = (): MapLike => ({ image: { width: 512, height: 512 } });

/** The grown species' own maps, as a load hands them over — #3322. */
function grownMaps(): GrownMaps {
  const pair = () => ({ colour: aMap(), normal: aMap() });
  return {
    leaves: pair(),
    bark: new Map(GROWN_BARK_NAMES.map((bark) => [bark, pair()])),
  } as unknown as GrownMaps;
}

const GROWN_MAPS = grownMaps();

/** What `GLTFLoader` leaves on a mesh of a generated tree: a colour map and a normal map. */
function loaderMaterial(name: string, transparent = false): Record<string, unknown> {
  return {
    name,
    transparent,
    alphaTest: 0,
    alphaHash: false,
    map: aTexture(),
    normalMap: aTexture(),
    dispose: () => undefined,
  };
}

const IDENTITY = { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] };

/** The size a loaded host records: 8 units tall and 4 across. */
const HOST = { height: 8, width: 4 };

/**
 * A loaded shape: a tree of two materials with its impostor's strip, or a
 * plant of one. `height` is what its file records, in its own units.
 */
function aShape(
  name: string,
  materials: readonly string[],
  tree: boolean,
  height = HOST.height,
): RealisticShape {
  const scene = {
    updateWorldMatrix: () => undefined,
    traverse: (visit: (node: unknown) => void) => {
      visit({
        isMesh: false,
        userData: {
          oyl_scan_height: height,
          oyl_scan_width: HOST.width,
          oyl_impostor_scale: 8.2,
          oyl_impostor_frames: 8,
        },
      });
      for (const material of materials) {
        visit({
          isMesh: true,
          geometry: aGeometry(),
          material: loaderMaterial(material, material === 'leaves'),
          matrixWorld: IDENTITY,
          userData: {},
        });
      }
    },
  } as unknown as Parameters<typeof prepareRealisticShape>[0];
  return prepareRealisticShape(
    scene,
    name,
    tree
      ? ({ image: { width: 2048, height: 512 } } as unknown as Parameters<
          typeof prepareRealisticShape
        >[2])
      : undefined,
  );
}

/** What a tree that is not its species' distant picture records as its height: not its host's. */
const SEED_HEIGHT = 6;

/** A world's vegetation as a load leaves it: the committed shapes, then every grown species. */
function aWorld(): Map<'tree-broadleaf' | 'tree-conifer' | 'shrub' | 'rock', RealisticShape[]> {
  const committed = realisticVegetation('generated');
  const world = new Map<'tree-broadleaf' | 'tree-conifer' | 'shrub' | 'rock', RealisticShape[]>();
  const hosts = new Map<string, RealisticShape>();
  for (const kind of ['tree-broadleaf', 'tree-conifer', 'shrub', 'rock'] as const) {
    const tree = kind === 'tree-broadleaf' || kind === 'tree-conifer';
    world.set(
      kind,
      committed[kind].map((model) => {
        // #4640: a strip only where the model names one, and a tree without
        // one drawn far off as the tree it names — as a load does.
        const shape = drawnFarAs(
          aShape(
            model.name,
            tree ? ['bark', 'leaves'] : ['plant'],
            model.impostor !== undefined,
            model.distantAs === undefined ? HOST.height : SEED_HEIGHT,
          ),
          model.distantAs === undefined ? undefined : hosts.get(model.distantAs),
        );
        hosts.set(model.name, shape);
        return shape;
      }),
    );
  }
  // #4640: only the species a setting plants, as a load grows them.
  for (const species of GROWN_SPECIES.filter((each) => isPlantedShape(each.id))) {
    const host = hosts.get(species.host);
    const grown = host === undefined ? undefined : grownShapeOf(species, host, GROWN_MAPS);
    if (grown === undefined) throw new Error(`${species.id}: not grown`);
    world.get(species.kind)?.push(grown);
  }
  return world;
}

const shapeOf = (world: ReturnType<typeof aWorld>, name: string): RealisticShape => {
  for (const shapes of world.values()) {
    const found = shapes.find((shape) => shape.name === name);
    if (found !== undefined) return found;
  }
  throw new Error(`no shape ${name}`);
};

type Belt = RealisticVegetationBelt;
type DrawnMesh = Belt['meshes'][number];

/** The mesh a belt draws a shape's full level with: the one over its first part's own geometry. */
const nearMeshOf = (belt: Belt, shape: RealisticShape): DrawnMesh => {
  const mesh = belt.meshes.find((each) => each.geometry === shape.parts[0]?.geometry);
  if (mesh === undefined) throw new Error(`${shape.name}: no near mesh`);
  return mesh;
};

/** The meshes a belt draws impostors with: the ones wearing an impostor's own material. */
const farMeshOf = (belt: Belt, shape: RealisticShape): DrawnMesh => {
  const mesh = belt.meshes.find((each) => each.material === shape.impostor?.material);
  if (mesh === undefined) throw new Error(`${shape.name}: no far mesh`);
  return mesh;
};

/** One instance's matrix, read as where it is and how big it is along each of its axes. */
function placed(mesh: DrawnMesh, instance = 0) {
  const m = Array.from(mesh.instanceMatrix.array).slice(instance * 16, instance * 16 + 16);
  const column = (at: number): number => Math.hypot(m[at] ?? 0, m[at + 1] ?? 0, m[at + 2] ?? 0);
  return {
    x: m[12] ?? 0,
    y: m[13] ?? 0,
    z: m[14] ?? 0,
    across: column(0),
    up: column(4),
    // How far its own up-axis leans from the world's, radians.
    lean: Math.acos(Math.min(1, (m[5] ?? 0) / column(4))),
  };
}

const item = (kind: ScatterItem['kind'], extra: Partial<ScatterItem> = {}): ScatterItem => ({
  kind,
  x: 3,
  y: 0.5,
  z: 24,
  rotation: 0.4,
  scale: 1,
  variant: 0,
  ...extra,
});

describe('a species grown in code, dressed as its host — #3252', () => {
  const host = aShape('generated_hornbeam_a', ['bark', 'leaves'], true);
  const lime = GROWN_SPECIES.find((species) => species.id === 'grown_lime');
  if (lime === undefined) throw new Error('no lime');
  const grown = grownShapeOf(lime, host, GROWN_MAPS);

  it('is its own wood and leaf cards, cut as the HOST’S are, at both levels', () => {
    if (grown === undefined) throw new Error('not grown');
    const tree = growTree(lime);
    expect(grown.name).toBe('grown_lime');
    expect(grown.triangles).toBe(tree.full.triangles);
    expect(grown.middle?.triangles).toBe(tree.middle?.triangles);
    expect(grown.extent).toBeCloseTo(Math.max(tree.heightMetres, tree.widthMetres), 6);
    expect(grown.parts.map((part) => part.material.name)).toEqual(['bark', 'leaves']);
    for (const [index, part] of grown.parts.entries()) {
      const hosted = host.parts[index]?.material;
      // A material of its own, cut where the host's is.
      expect(part.material).not.toBe(hosted);
      expect(part.material.alphaTest).toBe(hosted?.alphaTest);
      expect(part.material.vertexColors).toBe(true);
      expect(part.geometry.getAttribute('color').count).toBe(
        part.geometry.getAttribute('position').count,
      );
    }
    // The leaves are cut and the bark is not, as the host's are.
    expect(grown.parts[1]?.material.alphaTest).toBeGreaterThan(0);
    expect(grown.parts[0]?.material.alphaTest).toBe(0);
    // The middle level wears the full level's two materials: no third.
    expect(grown.middle?.parts.map((part) => part.material)).toEqual(
      grown.parts.map((part) => part.material),
    );
    expect(grown.impostor).toBeUndefined();
  });

  it('is drawn far off as its host’s impostor, scaled to its own height', () => {
    const tree = growTree(lime);
    expect(grown?.far).toEqual({
      host: 'generated_hornbeam_a',
      scale: tree.heightMetres / HOST.height,
    });
  });

  it('is nothing for a host that is not a generated tree: a scan, or a shape with other materials', () => {
    expect(
      grownShapeOf(lime, aShape('island_tree_02', ['branches', 'leaves'], true), GROWN_MAPS),
    ).toBeUndefined();
    expect(grownShapeOf(lime, aShape('boulder_01', ['plant'], false), GROWN_MAPS)).toBeUndefined();
  });

  it('a bush is one level and no far band, as every shrub is', () => {
    const thorn = GROWN_SPECIES.find((species) => species.id === 'grown_thorn');
    if (thorn === undefined) throw new Error('no thorn');
    const bush = grownShapeOf(
      thorn,
      aShape('generated_oak_c', ['bark', 'leaves'], true),
      GROWN_MAPS,
    );
    expect(bush?.middle).toBeUndefined();
    expect(bush?.far).toBeUndefined();
    expect(bush?.triangles).toBeLessThanOrEqual(REALISTIC_GROWN_TRIANGLES.shrub.full);
  });

  it('names the materials the COMMITTED generated trees carry, read off their files', () => {
    for (const hostName of new Set(GROWN_SPECIES.map((species) => species.host))) {
      const json = readGlb(join(SHIPPED, `${hostName}.glb`)).json as unknown as {
        readonly materials: readonly { readonly name: string }[];
      };
      expect(json.materials.map((material) => material.name).sort(), hostName).toEqual(
        [GROWN_HOST_MATERIALS.bark, GROWN_HOST_MATERIALS.leaves].sort(),
      );
    }
  });
});

describe('a species grown in code, in bark and leaves of its own — #3322', () => {
  type Worn = { readonly map: MapLike; readonly normalMap: MapLike };
  const maps = grownMaps() as unknown as {
    readonly leaves: { readonly colour: MapLike; readonly normal: MapLike };
    readonly bark: ReadonlyMap<GrownBark, { readonly colour: MapLike; readonly normal: MapLike }>;
  };
  const dressed = GROWN_SPECIES.map((species) => {
    const host = aShape(species.host, ['bark', 'leaves'], true);
    const shape = grownShapeOf(species, host, maps as unknown as GrownMaps);
    if (shape === undefined) throw new Error(`${species.id}: not grown`);
    const [bark, leaves] = shape.parts.map((part) => part.material) as unknown as [Worn, Worn];
    const hosted = host.parts.map((part) => part.material) as unknown as [Worn, Worn];
    return { id: species.id, kind: species.kind, species, shape, bark, leaves, hosted };
  });

  /** The least and most of a level's leaf cards' coordinates: `[u0, v0, u1, v1]`. */
  const cardBounds = (parts: RealisticShape['parts']): number[] => {
    const uv = parts[1]?.geometry.getAttribute('uv');
    if (uv === undefined) throw new Error('no leaf cards');
    const bounds = [Infinity, Infinity, -Infinity, -Infinity];
    for (let vertex = 0; vertex < uv.count; vertex += 1) {
      const [u, v] = [uv.array[vertex * 2] as number, uv.array[vertex * 2 + 1] as number];
      bounds[0] = Math.min(bounds[0] as number, u);
      bounds[1] = Math.min(bounds[1] as number, v);
      bounds[2] = Math.max(bounds[2] as number, u);
      bounds[3] = Math.max(bounds[3] as number, v);
    }
    return bounds;
  };

  it('dresses all six', () => {
    expect(dressed).toHaveLength(6);
  });

  it.each(dressed)(
    '$id: its leaf cards read its own cell of the ONE atlas, at every level',
    ({ id, shape, leaves, hosted }) => {
      const wear = GROWN_WEAR[id];
      if (wear === undefined) throw new Error(`${id}: wears nothing`);
      // The atlas itself, colour and normal: one texture, whoever reads it.
      expect(leaves.map).toBe(maps.leaves.colour);
      expect(leaves.normalMap).toBe(maps.leaves.normal);
      expect(leaves.map).not.toBe(hosted[1].map);
      // Every card spans its cell and none leaves it.
      const { offset, repeat } = leafCellTransform(wear.leaf);
      const cell = [offset[0], offset[1], offset[0] + repeat[0], offset[1] + repeat[1]];
      for (const parts of [
        shape.parts,
        ...(shape.middle === undefined ? [] : [shape.middle.parts]),
      ]) {
        cardBounds(parts).forEach((edge, which) => {
          expect(edge, `${id} edge ${String(which)}`).toBeCloseTo(cell[which] as number, 6);
        });
      }
      expect(repeat).toEqual([1 / GROWN_LEAF_ATLAS.columns, 1 / GROWN_LEAF_ATLAS.rows]);
    },
  );

  it.each(dressed)(
    '$id: its wood reads a bark of its own by length, and its host’s as it always did',
    ({ id, species, shape }) => {
      // Only the leaf cards are taken into a cell. A tile of its own bark must
      // not stretch (`grown-trees.ts` §`barkTiled`); a host's is read a ring a tile.
      const grown = growTree(species);
      const own = GROWN_WEAR[id]?.bark !== undefined;
      const levels = [
        [shape.parts, grown.full] as const,
        ...(shape.middle === undefined || grown.middle === undefined
          ? []
          : [[shape.middle.parts, grown.middle] as const]),
      ];
      for (const [parts, level] of levels) {
        const uv = parts[0]?.geometry.getAttribute('uv');
        expect(Array.from(uv?.array ?? [])).toEqual(
          Array.from(own ? level.barkTiled : level.bark.uvs),
        );
      }
      expect(Array.from(grown.full.barkTiled)).not.toEqual(Array.from(grown.full.bark.uvs));
    },
  );

  it.each(dressed)(
    '$id: a tree wears a bark of its own, and a bush its host’s',
    ({ id, kind, bark, hosted }) => {
      const own = GROWN_WEAR[id]?.bark;
      expect(own !== undefined).toBe(kind !== 'shrub');
      if (own === undefined) {
        expect(bark.map).toBe(hosted[0].map);
        expect(bark.normalMap).toBe(hosted[0].normalMap);
        return;
      }
      expect(bark.map).toBe(maps.bark.get(own)?.colour);
      expect(bark.normalMap).toBe(maps.bark.get(own)?.normal);
      expect(bark.map).not.toBe(hosted[0].map);
    },
  );

  it.each(dressed)('$id: is still two materials, so one draw call a level once merged', (each) => {
    expect(new Set(each.shape.parts.map((part) => part.material)).size).toBe(2);
    expect(each.shape.middle?.parts.map((part) => part.material) ?? []).toEqual(
      each.shape.middle === undefined ? [] : each.shape.parts.map((part) => part.material),
    );
  });
});

describe('which shape a setting’s item is drawn as — #3252', () => {
  it('draws a park’s tree as its maple (#4640; the grown lime before) and the same slot with no setting as the oak it was', () => {
    const world = aWorld();
    const belt = new RealisticVegetationBelt(world);
    belt.update([item('tree-broadleaf', { setting: 'park' })], POSE);
    expect(nearMeshOf(belt, shapeOf(world, 'generated_maple_b')).count).toBe(1);
    expect(nearMeshOf(belt, shapeOf(world, 'generated_oak_a')).count).toBe(0);
    belt.update([item('tree-broadleaf')], POSE);
    expect(nearMeshOf(belt, shapeOf(world, 'generated_maple_b')).count).toBe(0);
    expect(nearMeshOf(belt, shapeOf(world, 'generated_oak_a')).count).toBe(1);
    belt.dispose();
  });

  it('draws a hedgerow’s bush as the thorn, a park’s as the laurel and a wild one as the scrub', () => {
    const world = aWorld();
    const belt = new RealisticVegetationBelt(world);
    const drawnAs = (setting: ScatterItem['setting']): string[] => {
      belt.update([item('shrub', setting === undefined ? {} : { setting })], POSE);
      return (world.get('shrub') ?? [])
        .filter((shape) => nearMeshOf(belt, shape).count === 1)
        .map((shape) => shape.name);
    };
    expect(drawnAs('hedgerow')).toEqual(['grown_thorn']);
    expect(drawnAs('park')).toEqual(['grown_laurel']);
    expect(drawnAs(undefined)).toEqual(['shrub_02_a']);
    // #4669: a wood's first bush is a fern, where it was the scrub.
    expect(drawnAs('wood')).toEqual(['fern_02_b']);
    belt.dispose();
  });

  it('draws each of #4669’s bushes where its setting grows it, and its rocks by their ground', () => {
    const world = aWorld();
    const belt = new RealisticVegetationBelt(world);
    const drawnAs = (
      kind: 'shrub' | 'rock',
      setting: ScatterItem['setting'],
      variant: number,
    ): string[] => {
      belt.update([item(kind, setting === undefined ? { variant } : { setting, variant })], POSE);
      return (world.get(kind) ?? [])
        .filter((shape) => nearMeshOf(belt, shape).count === 1)
        .map((shape) => shape.name);
    };
    expect(drawnAs('shrub', 'hedgerow', 2)).toEqual(['othonna_cerarioides_g']);
    expect(drawnAs('shrub', 'pasture', 1)).toEqual(['othonna_cerarioides_d']);
    expect(drawnAs('shrub', 'park', 1)).toEqual(['didelta_spinosa_small']);
    expect(drawnAs('shrub', 'wood-edge', 1)).toEqual(['fern_02_b']);
    expect(drawnAs('rock', 'wood', 0)).toEqual(['rock_moss_slab']);
    expect(drawnAs('rock', 'wood', 1)).toEqual(['rock_moss_block']);
    expect(drawnAs('rock', 'pasture', 0)).toEqual(['rock_field_low']);
    expect(drawnAs('rock', 'hedgerow', 0)).toEqual(['rock_stone_group']);
    expect(drawnAs('rock', 'open', 1)).toEqual(['rock_field_block']);
    // CONTROL: with no map every rock is the boulder, and a bush the scrub, whatever its slot.
    for (let variant = 0; variant < 6; variant += 1) {
      expect(drawnAs('rock', undefined, variant)).toEqual(['boulder_01']);
      expect(drawnAs('shrub', undefined, variant)).toEqual([
        variant % 2 === 0 ? 'shrub_02_a' : 'shrub_02_c',
      ]);
    }
    belt.dispose();
  });

  it('CONTROL: a world without a shape the setting names folds the variant into what it has', () => {
    // #4640: a park names no grown tree now, so the shape left out is one of
    // its committed ones — its plane.
    const world = aWorld();
    for (const [kind, shapes] of world) {
      world.set(
        kind,
        shapes.filter((shape) => shape.name !== 'generated_plane_b'),
      );
    }
    const broadleaves = world.get('tree-broadleaf') ?? [];
    expect(broadleaves).toHaveLength(14);
    const belt = new RealisticVegetationBelt(world);
    belt.update([item('tree-broadleaf', { setting: 'park', variant: 5 })], POSE);
    // 5 % 14: the sixth shape there is, as every world drew before #3252 —
    // and not the plane's neighbour in the park's own table.
    expect(broadleaves[5]?.name).toBe('generated_hornbeam_b');
    expect(nearMeshOf(belt, shapeOf(world, 'generated_hornbeam_b')).count).toBe(1);
    belt.dispose();
  });
});

describe('how big and how built an instance is drawn — #3252', () => {
  it('sizes a park’s maple by its age there and builds it taller or stouter by where it stands', () => {
    const world = aWorld();
    const belt = new RealisticVegetationBelt(world);
    const maple = shapeOf(world, 'generated_maple_b');
    const tree = item('tree-broadleaf', { setting: 'park', scale: 1.2 });
    belt.update([tree], POSE);
    const drawn = placed(nearMeshOf(belt, maple));
    const size =
      (sceneryFitMetres('tree-broadleaf') *
        1.2 *
        ageScale('park', 'generated_maple_b', tree.x, tree.z)) /
      maple.extent;
    const build = instanceBuild('park', tree.x, tree.z, { height: 0, girth: 0 });
    expect(ageScale('park', 'generated_maple_b', tree.x, tree.z)).toBeGreaterThan(1.1);
    expect(drawn.up).toBeCloseTo(size * build.height, 5);
    expect(drawn.across).toBeCloseTo(size * build.girth, 5);
    expect(drawn.up).not.toBeCloseTo(drawn.across, 3);
    expect([drawn.x, drawn.y, drawn.z]).toEqual([tree.x, tree.y, tree.z]);
    belt.dispose();
  });

  it('draws the world with no map at the size it was: its fit and its scale, the same every way', () => {
    const world = aWorld();
    const belt = new RealisticVegetationBelt(world);
    const oak = shapeOf(world, 'generated_oak_a');
    belt.update([item('tree-broadleaf', { scale: 1.2 })], POSE);
    const drawn = placed(nearMeshOf(belt, oak));
    const size = (sceneryFitMetres('tree-broadleaf') * 1.2) / oak.extent;
    expect(drawn.up).toBeCloseTo(size, 6);
    expect(drawn.across).toBeCloseTo(size, 6);
    belt.dispose();
  });
});

describe('a tree is ranked by the size it is drawn at — #3252’s review', () => {
  it('ranks, and so draws, a tree whose DRAWN crown reaches the view where its scale alone does not', () => {
    const world = aWorld();
    const maple = shapeOf(world, 'generated_maple_b');
    // How far the shape reaches from its trunk and above its base, in its own units.
    let reach = 0;
    let top = 0;
    for (const part of maple.parts) {
      part.geometry.computeBoundingBox();
      const box = part.geometry.boundingBox;
      if (box === null) continue;
      reach = Math.max(
        reach,
        Math.hypot(
          Math.max(Math.abs(box.min.x), Math.abs(box.max.x)),
          Math.max(Math.abs(box.min.z), Math.abs(box.max.z)),
        ),
      );
      top = Math.max(top, box.max.y);
    }
    const fit = sceneryFitMetres('tree-broadleaf') / maple.extent;
    // Walk the edge of the view for a place where the rule itself says so.
    const found = (() => {
      for (let x = 6; x < 90; x += 0.25) {
        for (let z = -30; z < 60; z += 0.25) {
          const tree = item('tree-broadleaf', { setting: 'park', x, z });
          const drawn = drawnScale(tree);
          const [across, up] = [drawn.across, drawn.up];
          if (
            !treeCanBeSeen(tree, POSE, reach * fit, top * fit) &&
            treeCanBeSeen(tree, POSE, reach * fit * across, top * fit * up)
          ) {
            return tree;
          }
        }
      }
      throw new Error('no such place');
    })();
    const belt = new RealisticVegetationBelt(world);
    belt.update([found], POSE);
    // In the frame at all, and then seen because of its drawn size: its full level is drawn.
    expect(nearMeshOf(belt, maple).count).toBe(1);
    belt.dispose();
  });
});

describe('a seed is drawn far off as the first of its species — #4640', () => {
  const FAR_ONLY = { ...HARD_SWAP_TREE_LEVELS, near: 0 };

  it('names the host and scales its picture to the seed’s own height', () => {
    const host = aShape('generated_maple_a', ['bark', 'leaves'], true);
    const seed = aShape('generated_maple_b', ['bark', 'leaves'], false, 6);
    expect(seed.impostor).toBeUndefined();
    const drawn = drawnFarAs(seed, host);
    expect(drawn.far).toEqual({ host: 'generated_maple_a', scale: 6 / HOST.height });
    // Everything else of it is its own.
    expect({ ...drawn, far: undefined }).toEqual({ ...seed, far: undefined });
  });

  it('is itself where there is no host, or the host has no picture or records no height', () => {
    const seed = aShape('generated_maple_b', ['bark', 'leaves'], false, 6);
    expect(drawnFarAs(seed, undefined)).toBe(seed);
    const bare = aShape('generated_maple_a', ['bark', 'leaves'], false);
    expect(drawnFarAs(seed, bare)).toBe(seed);
    const host = aShape('generated_maple_a', ['bark', 'leaves'], true);
    const unsized = { ...host, height: undefined };
    expect(drawnFarAs(seed, unsized)).toBe(seed);
    const flat = { ...seed, height: undefined };
    expect(drawnFarAs(flat, host)).toBe(flat);
  });

  it('draws a far park maple in the first maple’s impostor mesh, beside one, at its own height', () => {
    const world = aWorld();
    const belt = new RealisticVegetationBelt(world, FAR_ONLY);
    const second = shapeOf(world, 'generated_maple_b');
    const first = shapeOf(world, 'generated_maple_a');
    expect(second.impostor).toBeUndefined();
    expect(second.far?.host).toBe('generated_maple_a');
    // A park's first slot is the second maple; a hedgerow's is the first.
    const parkTree = item('tree-broadleaf', { setting: 'park', z: 40 });
    const hedgeTree = item('tree-broadleaf', { setting: 'hedgerow', z: 60 });
    belt.update([parkTree, hedgeTree], POSE);
    const far = farMeshOf(belt, first);
    expect(far.count).toBe(2);
    expect(nearMeshOf(belt, second).count).toBe(0);
    const fit = sceneryFitMetres('tree-broadleaf');
    const size =
      (fit * ageScale('park', 'generated_maple_b', parkTree.x, parkTree.z)) / second.extent;
    const build = instanceBuild('park', parkTree.x, parkTree.z, { height: 0, girth: 0 });
    // The host's picture is HOST.height units tall: scaled, it stands as tall as the seed.
    expect(second.height).toBe(SEED_HEIGHT);
    expect(placed(far, 0).up * HOST.height).toBeCloseTo(size * build.height * SEED_HEIGHT, 4);
    // And the first maple beside it is drawn at its own size.
    const own =
      (fit * ageScale('hedgerow', 'generated_maple_a', hedgeTree.x, hedgeTree.z)) / first.extent;
    const ownBuild = instanceBuild('hedgerow', hedgeTree.x, hedgeTree.z, { height: 0, girth: 0 });
    expect(placed(far, 1).up).toBeCloseTo(own * ownBuild.height, 5);
    belt.dispose();
  });

  it('draws every committed tree far off in some mesh: none is left without a far band', () => {
    const world = aWorld();
    const belt = new RealisticVegetationBelt(world, FAR_ONLY);
    for (const kind of ['tree-broadleaf', 'tree-conifer'] as const) {
      for (const shape of world.get(kind) ?? []) {
        if (shape.name.startsWith('grown_')) continue;
        const host = shape.far === undefined ? shape : shapeOf(world, shape.far.host);
        expect(host.impostor, shape.name).toBeDefined();
        expect(() => farMeshOf(belt, host), shape.name).not.toThrow();
        // Of its own species: its name but for the seed's letter.
        expect(host.name.slice(0, -1), shape.name).toBe(shape.name.slice(0, -1));
      }
    }
    belt.dispose();
  });
});

describe('a grown tree’s far band is its host’s own mesh — #3252', () => {
  it('adds no far mesh: as many impostor meshes with the grown species as without', () => {
    const world = aWorld();
    const belt = new RealisticVegetationBelt(world);
    const impostors = (each: Belt): number =>
      each.meshes.filter((mesh) =>
        [...world.values()].flat().some((shape) => shape.impostor?.material === mesh.material),
      ).length;
    // #4640: one a SPECIES — five broadleaves and two conifers — for the
    // twenty-one committed trees; six until then, one a tree.
    expect(impostors(belt)).toBe(7);
    expect(new Set(belt.meshes).size).toBe(belt.meshes.length);
    belt.dispose();
  });
});

describe('a rock sits in the ground — #3252', () => {
  it('is set into the ground by its seat’s share of its drawn height, and tipped', () => {
    const world = aWorld();
    const belt = new RealisticVegetationBelt(world);
    const boulder = shapeOf(world, 'boulder_01');
    const rock = item('rock', { x: 4, z: 18, scale: 0.9 });
    belt.update([rock], POSE);
    const drawn = placed(nearMeshOf(belt, boulder));
    const seat = rockSeat(rock.x, rock.z, { sink: 0, tilt: 0, azimuth: 0 });
    const geometry = boulder.parts[0]?.geometry;
    geometry?.computeBoundingBox();
    const height = geometry?.boundingBox?.max.y ?? 0;
    const size = (sceneryFitMetres('rock') * 0.9) / boulder.extent;
    expect(height).toBeGreaterThan(0);
    expect(drawn.y).toBeCloseTo(rock.y - seat.sink * height * size, 6);
    expect(drawn.y).toBeLessThan(rock.y - ROCK_SEAT.sink[0] * height * size + 1e-9);
    expect(drawn.lean).toBeCloseTo(seat.tilt, 5);
    expect(seat.tilt).toBeGreaterThan(0.01);
    expect([drawn.x, drawn.z]).toEqual([rock.x, rock.z]);
    belt.dispose();
  });

  it('sets a group of stones barely into the ground and all but level, by its own seat — #4669', () => {
    const world = aWorld();
    const belt = new RealisticVegetationBelt(world);
    const group = shapeOf(world, 'rock_stone_group');
    const rock = item('rock', { x: 4, z: 18, scale: 0.9, setting: 'hedgerow' });
    belt.update([rock], POSE);
    const drawn = placed(nearMeshOf(belt, group));
    const seat = { ...rockSeat(rock.x, rock.z, { sink: 0, tilt: 0, azimuth: 0 }, group.name) };
    const boulders = { ...rockSeat(rock.x, rock.z, { sink: 0, tilt: 0, azimuth: 0 }) };
    const geometry = group.parts[0]?.geometry;
    geometry?.computeBoundingBox();
    const height = geometry?.boundingBox?.max.y ?? 0;
    // A rock in a setting has a build of its own: by the height it is DRAWN at.
    const size = (sceneryFitMetres('rock') * drawnScale(rock).up) / group.extent;
    expect(height).toBeGreaterThan(0);
    expect(drawn.y).toBeCloseTo(rock.y - seat.sink * height * size, 6);
    expect(drawn.lean).toBeCloseTo(seat.tilt, 5);
    // Shallower and flatter than the boulder would sit at the same place.
    expect(drawn.y).toBeGreaterThan(rock.y - boulders.sink * height * size + 1e-6);
    expect(drawn.lean).toBeLessThanOrEqual((ROCK_SEATS[group.name]?.tiltRadians ?? 0) + 1e-6);
    expect(drawn.lean).toBeLessThan(boulders.tilt);
    belt.dispose();
  });

  it('CONTROL: a shrub beside it stands on the ground, upright', () => {
    const world = aWorld();
    const belt = new RealisticVegetationBelt(world);
    const shrub = item('shrub', { x: 4, z: 18 });
    belt.update([shrub], POSE);
    const drawn = placed(nearMeshOf(belt, shapeOf(world, 'shrub_02_a')));
    expect(drawn.y).toBe(shrub.y);
    expect(drawn.lean).toBeCloseTo(0, 6);
    belt.dispose();
  });
});

describe('a tree and a bush lean, the same at every level — #4669', () => {
  /** Every tree an impostor: no full and no middle slot. */
  const FAR_ONLY = { ...HARD_SWAP_TREE_LEVELS, near: 0 };
  /** One instance's matrix as its three axes and where it stands. */
  const axes = (mesh: DrawnMesh, instance = 0) => {
    const m = Array.from(mesh.instanceMatrix.array).slice(instance * 16, instance * 16 + 16);
    const column = (at: number): [number, number, number] => [
      m[at] ?? 0,
      m[at + 1] ?? 0,
      m[at + 2] ?? 0,
    ];
    return { across: column(0), up: column(4), along: column(8), centre: column(12) };
  };
  /** A park's maple that leans by most of its bound: found by asking place after place. */
  const leaning = (() => {
    for (let place = 0; place < 4_000; place += 1) {
      const tree = item('tree-broadleaf', { setting: 'park', x: 3 + place * 0.01, z: 40 });
      const lean = instanceLean(tree, { tilt: 0, azimuth: 0 });
      if (lean.tilt > LEAN_BOUND_RADIANS['tree-broadleaf'] * 0.9) return tree;
    }
    throw new Error('no park tree leans enough');
  })();
  const lean = { ...instanceLean(leaning, { tilt: 0, azimuth: 0 }) };

  it('tips a park’s tree about its own foot by its lean, toward its own azimuth, and no bigger', () => {
    const world = aWorld();
    const belt = new RealisticVegetationBelt(world);
    const maple = shapeOf(world, 'generated_maple_b');
    belt.update([leaning], POSE);
    const near = nearMeshOf(belt, maple);
    expect(near.count).toBe(1);
    const drawn = placed(near);
    expect(lean.tilt).toBeGreaterThan(0.04);
    expect(drawn.lean).toBeCloseTo(lean.tilt, 5);
    // Its foot stands where it stood, and it is the size it was.
    expect(drawn.x).toBeCloseTo(leaning.x, 5);
    expect([drawn.y, drawn.z]).toEqual([leaning.y, leaning.z]);
    const scaled = drawnScale(leaning);
    const fit = sceneryFitMetres('tree-broadleaf') / maple.extent;
    expect(drawn.up).toBeCloseTo(fit * scaled.up, 5);
    expect(drawn.across).toBeCloseTo(fit * scaled.across, 5);
    // Tipped about the horizontal axis (cos a, 0, sin a): straight up goes to
    // (−sin a · sin t, cos t, cos a · sin t), which is what every guard reads.
    const up = axes(near).up.map((value) => value / drawn.up);
    expect(up[0]).toBeCloseTo(-Math.sin(lean.azimuth) * Math.sin(lean.tilt), 5);
    expect(up[1]).toBeCloseTo(Math.cos(lean.tilt), 5);
    expect(up[2]).toBeCloseTo(Math.cos(lean.azimuth) * Math.sin(lean.tilt), 5);
    belt.dispose();
  });

  it('is cut from a frame where the belt’s own matrix puts a leaf of it, by the guard’s own arithmetic', () => {
    // `near-field.ts` §`shapeMeets` undoes and redoes the lean in arithmetic
    // of its own; this holds it to the matrix the belt writes for the same tree.
    const world = aWorld();
    const belt = new RealisticVegetationBelt(world);
    const maple = shapeOf(world, 'generated_maple_b');
    const tree = { ...leaning, rotation: 0.7 };
    belt.update([tree], POSE);
    const m = Array.from(nearMeshOf(belt, maple).instanceMatrix.array).slice(0, 16);
    // A leaf near the top of the crown, in the item's own frame at a scale of 1 — metres.
    const leafAt = [0.3, 4.2, 0.2] as const;
    const fit = sceneryFitMetres('tree-broadleaf') / maple.extent;
    const model = leafAt.map((value) => value / fit);
    const drawnAt = [0, 1, 2].map(
      (row) =>
        (m[row] ?? 0) * (model[0] ?? 0) +
        (m[4 + row] ?? 0) * (model[1] ?? 0) +
        (m[8 + row] ?? 0) * (model[2] ?? 0) +
        (m[12 + row] ?? 0),
    );
    const leaf = Float32Array.from([
      ...[leafAt[0] - 0.01, leafAt[1], leafAt[2]],
      ...[leafAt[0] + 0.01, leafAt[1], leafAt[2]],
      ...[leafAt[0], leafAt[1] + 0.02, leafAt[2] + 0.01],
    ]);
    /** A camera with a point just inside it, looking square to the way the tree leans. */
    const lookingAt = (x: number, y: number, z: number) => {
      const along = { x: Math.cos(lean.azimuth), z: Math.sin(lean.azimuth) };
      const eye = { x: x - along.x * 0.08, y, z: z - along.z * 0.08 };
      return nearPyramid(
        { eye, target: { x: eye.x + along.x * 25, y, z: eye.z + along.z * 25 } },
        16 / 10,
      );
    };
    const where = lookingAt(drawnAt[0] ?? 0, drawnAt[1] ?? 0, drawnAt[2] ?? 0);
    expect(shapeMeets(tree, leaf, where, 'realistic')).toBe(true);
    // CONTROL: read as standing plumb, the leaf is a hand's breadth away and not cut.
    expect(shapeMeets(tree, leaf, where, 'stylised')).toBe(false);
    belt.dispose();
  });

  it('leans a bush by its own smaller hash, up to five degrees', () => {
    const world = aWorld();
    const belt = new RealisticVegetationBelt(world);
    const bush = item('shrub', { setting: 'pasture', variant: 1, x: 4, z: 18 });
    belt.update([bush], POSE);
    const drawn = placed(nearMeshOf(belt, shapeOf(world, 'othonna_cerarioides_d')));
    const own = instanceLean(bush, { tilt: 0, azimuth: 0 }).tilt;
    expect(own).toBeGreaterThan(0);
    expect(own).toBeLessThanOrEqual(LEAN_BOUND_RADIANS.shrub);
    expect(drawn.lean).toBeCloseTo(own, 5);
    expect(drawn.y).toBe(bush.y);
    belt.dispose();
  });

  it('CONTROL: a tree with no map, on a street and in a garden stands plumb, to the bit', () => {
    const world = aWorld();
    const belt = new RealisticVegetationBelt(world);
    for (const setting of [undefined, 'street', 'garden'] as const) {
      const tree = { ...leaning, setting };
      belt.update([tree], POSE);
      const near = belt.meshes.find(
        (mesh) => mesh.count === 1 && mesh.instanceMatrix.array[13] === tree.y,
      );
      if (near === undefined) throw new Error(`${String(setting)}: not drawn`);
      const { up } = axes(near);
      expect([up[0], up[2]], String(setting)).toEqual([0, 0]);
      expect(up[1]).toBeGreaterThan(0);
    }
    belt.dispose();
  });

  it('writes its far band the SAME matrix, so its impostor leans and stands as tall as its mesh', () => {
    const world = aWorld();
    const hornbeam = shapeOf(world, 'generated_maple_a');
    // A tree that is its species' own distant picture, so near and far are one
    // shape and one size: a hedgerow's first maple (#4640 — every tree of a
    // park's is drawn far off as another seed's). The lean is by where it
    // stands, so it is the park tree's.
    const slot = SCENERY_PLAN.hedgerow['tree-broadleaf'].indexOf('generated_maple_a');
    expect(slot).toBeGreaterThanOrEqual(0);
    expect(hornbeam.far).toBeUndefined();
    const tree = { ...leaning, setting: 'hedgerow' as const, variant: slot };
    const nearBelt = new RealisticVegetationBelt(world);
    nearBelt.update([tree], POSE);
    const near = axes(nearMeshOf(nearBelt, hornbeam));
    const farBelt = new RealisticVegetationBelt(world, FAR_ONLY);
    farBelt.update([tree], POSE);
    const farMesh = farMeshOf(farBelt, hornbeam);
    expect(farMesh.count).toBe(1);
    expect(nearMeshOf(farBelt, hornbeam).count).toBe(0);
    const far = axes(farMesh);
    expect(far).toEqual(near);
    // Taller than it is wide, and leaning: what the far band did not show until #4669.
    const tall = Math.hypot(...far.up);
    const wide = Math.hypot(...far.across);
    expect(Math.abs(tall / wide - 1)).toBeGreaterThan(0.005);

    // Now the impostor's own corner sum, run on that matrix: a point of the
    // picture `h` scan-units up its middle stands where the mesh's point
    // (0, h, 0) stands.
    const material = hornbeam.impostor?.material as unknown as {
      defines: Record<string, string>;
      vertexShader: string;
    };
    expect(material.vertexShader).toContain(IMPOSTOR_CORNER_GLSL);
    expect(material.vertexShader).toContain(
      'vec3 up = (instanceMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;',
    );
    expect(material.vertexShader).toContain(
      'vec3 world = oylImpostorCorner(centre, right, up, size, position.x, position.y);',
    );
    const [quadW, quadH, quadBottom] = [
      Number(material.defines['QUAD_W']),
      Number(material.defines['QUAD_H']),
      Number(material.defines['QUAD_BOTTOM']),
    ];
    const program = new GlslProgram(
      `const float QUAD_W = ${quadW.toFixed(5)}; const float QUAD_H = ${quadH.toFixed(5)}; const float QUAD_BOTTOM = ${quadBottom.toFixed(5)}; ${IMPOSTOR_CORNER_GLSL}`,
    );
    const right = [0.6, 0, -0.8];
    for (const h of [0, HOST.height / 2, HOST.height]) {
      const y = (h - quadBottom) / quadH;
      const corner = program.call('oylImpostorCorner', far.centre, right, far.up, wide, 0, y);
      const mesh = far.centre.map((value, axis) => value + (near.up[axis] ?? 0) * h);
      (corner as number[]).forEach((value, axis) => {
        expect(value, `h ${String(h)} axis ${String(axis)}`).toBeCloseTo(mesh[axis] ?? 0, 4);
      });
    }
    // Its top has moved sideways by its lean, and is not where a plumb quad's would be.
    const top = program.call(
      'oylImpostorCorner',
      far.centre,
      right,
      far.up,
      wide,
      0,
      (HOST.height - quadBottom) / quadH,
    ) as number[];
    const sideways = Math.hypot((top[0] ?? 0) - leaning.x, (top[2] ?? 0) - leaning.z);
    expect(sideways).toBeCloseTo(Math.sin(lean.tilt) * tall * HOST.height, 4);
    expect(sideways).toBeGreaterThan(0.1);
    // And across the quad it is as wide as it was: by the girth, along `right`.
    const edge = program.call('oylImpostorCorner', far.centre, right, far.up, wide, 0.5, 0);
    const base = program.call('oylImpostorCorner', far.centre, right, far.up, wide, 0, 0);
    if (typeof edge === 'number' || typeof base === 'number') throw new Error('wanted a vec3');
    expect(Math.hypot(...edge.map((value, axis) => value - (base[axis] ?? 0)))).toBeCloseTo(
      0.5 * quadW * wide,
      5,
    );
    nearBelt.dispose();
    farBelt.dispose();
  });

  it('CONTROL: an upright instance as tall as it is wide is drawn by the sum it was', () => {
    const program = new GlslProgram(
      `const float QUAD_W = 2.0; const float QUAD_H = 8.2; const float QUAD_BOTTOM = -0.1; ${IMPOSTOR_CORNER_GLSL}`,
    );
    const centre = [3, 0.5, 24];
    const right = [0.6, 0, -0.8];
    const size = 0.55;
    for (const [x, y] of [
      [-0.5, 0],
      [0.5, 1],
      [0.25, 0.4],
    ] as const) {
      const before = centre.map(
        (value, axis) =>
          value + (right[axis] ?? 0) * x * 2 * size + (axis === 1 ? (-0.1 + y * 8.2) * size : 0),
      );
      expect(program.call('oylImpostorCorner', centre, right, [0, size, 0], size, x, y)).toEqual(
        before,
      );
    }
  });

  it('ranks, and so draws, a tree whose LEANING crown reaches the view where it would not standing plumb', () => {
    const world = aWorld();
    const maple = shapeOf(world, 'generated_maple_b');
    let reach = 0;
    let top = 0;
    for (const part of maple.parts) {
      part.geometry.computeBoundingBox();
      const box = part.geometry.boundingBox;
      if (box === null) continue;
      reach = Math.max(
        reach,
        Math.hypot(
          Math.max(Math.abs(box.min.x), Math.abs(box.max.x)),
          Math.max(Math.abs(box.min.z), Math.abs(box.max.z)),
        ),
      );
      top = Math.max(top, box.max.y);
    }
    const fit = sceneryFitMetres('tree-broadleaf') / maple.extent;
    const found = (() => {
      for (let x = 6; x < 90; x += 0.05) {
        for (let z = -30; z < 60; z += 0.25) {
          const tree = item('tree-broadleaf', { setting: 'park', x, z });
          const drawn = drawnScale(tree);
          const radius = reach * fit * drawn.across;
          const height = top * fit * drawn.up;
          if (
            !treeCanBeSeen(tree, POSE, radius, height) &&
            treeCanBeSeen(tree, POSE, radius + leanShift(tree, height), height)
          ) {
            return tree;
          }
        }
      }
      throw new Error('no such place');
    })();
    const belt = new RealisticVegetationBelt(world);
    belt.update([found], POSE);
    expect(nearMeshOf(belt, maple).count).toBe(1);
    belt.dispose();
  });
});

describe('a garden’s bush beside a house and a rider — #4385', () => {
  it('stands from knee-high to shoulder-high, of either garden shape', () => {
    const fit = sceneryFitMetres('shrub');
    const names = new Set(SCENERY_PLAN.garden.shrub);
    expect(names.size).toBe(2);
    for (const name of names) {
      const species = GROWN_SPECIES.find((each) => each.id === name);
      if (species === undefined) throw new Error(`${name}: not grown`);
      const bush = growTree(species);
      // Fitted by its largest extent, as the belt fits it: its height at a scale of 1.
      const tall = (fit * bush.heightMetres) / Math.max(bush.heightMetres, bush.widthMetres);
      const [least, most] = GARDEN_SHRUB_SCALE;
      expect(tall * least, name).toBeGreaterThanOrEqual(0.85);
      expect(tall * most, name).toBeGreaterThanOrEqual(1.35);
      // Below a rider's eye on the bike, and well under a house's eaves.
      expect(tall * most, name).toBeLessThanOrEqual(1.6);
    }
    // No two a size: the largest is half as big again as the smallest, and more.
    expect(GARDEN_SHRUB_SCALE[1] / GARDEN_SHRUB_SCALE[0]).toBeGreaterThan(1.5);
  });
});

describe('the shrub meshes are spent on screen — #4385', () => {
  /** A street of garden bushes: one every 6 m, 9 m off the road, from `from` to `to` along it. */
  const bushes = (from: number, to: number): ScatterItem[] => {
    const found: ScatterItem[] = [];
    for (let z = from; z <= to; z += 6) found.push(item('shrub', { setting: 'garden', x: 9, z }));
    return found;
  };
  const drawnAlong = (belt: Belt, world: ReturnType<typeof aWorld>): number[] => {
    const found: number[] = [];
    for (const name of ['grown_laurel', 'grown_thorn']) {
      const mesh = nearMeshOf(belt, shapeOf(world, name));
      for (let at = 0; at < mesh.count; at += 1) found.push(placed(mesh, at).z);
    }
    return found.sort((a, b) => a - b);
  };

  it('draws the nearest eight the camera can see, and none of them behind it', () => {
    const world = aWorld();
    const belt = new RealisticVegetationBelt(world);
    // Nine behind the rider, every one nearer than the eighth ahead, and twelve ahead.
    const behind = bushes(-54, -6);
    const ahead = bushes(18, 84);
    expect(behind.length).toBeGreaterThan(REALISTIC_NEAR_MESHES.shrub);
    belt.update([...behind, ...ahead], POSE);
    expect(drawnAlong(belt, world)).toEqual(
      ahead.slice(0, REALISTIC_NEAR_MESHES.shrub).map((bush) => bush.z),
    );
    // And a ground blob under each of them, as under every shrub drawn as a mesh.
    expect(belt.grounded.count).toBe(REALISTIC_NEAR_MESHES.shrub);
    belt.dispose();
  });

  it('CONTROL: ranked as before #617’s review, the bushes behind the rider take the meshes', () => {
    const world = aWorld();
    const belt = new RealisticVegetationBelt(world, {
      ...REALISTIC_TREE_LEVELS,
      rankOnly: 'in-view',
    });
    belt.update([...bushes(-54, -6), ...bushes(18, 84)], POSE);
    const drawn = drawnAlong(belt, world);
    expect(drawn).toHaveLength(REALISTIC_NEAR_MESHES.shrub);
    expect(drawn.filter((z) => z < 0).length).toBeGreaterThan(REALISTIC_NEAR_MESHES.shrub / 2);
    belt.dispose();
  });
});

/** A geometry's triangles, indexed or not. */
const trianglesOf = (geometry: Geometry): number =>
  (geometry.index?.count ?? geometry.getAttribute('position').count) / 3;

/** A geometry's lowest and highest value along an axis, over the vertices `keep` admits. */
function span(geometry: Geometry, axis: 0 | 1 | 2, keep: (at: number) => boolean = () => true) {
  const position = geometry.getAttribute('position');
  let low = Infinity;
  let high = -Infinity;
  for (let at = 0; at < position.count; at += 1) {
    if (!keep(at)) continue;
    const value = position.getComponent(at, axis);
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  return { low, high };
}

describe('the realistic stone wall is a drystone wall — #3252', () => {
  const wall = stoneWallGeometry();
  const position = wall.getAttribute('position');

  it('is battered and coped: narrower at its top than its foot, its top broken and not ruled', () => {
    const foot = span(wall, 0, (at) => position.getY(at) < -0.4);
    const head = span(wall, 0, (at) => position.getY(at) > 0.8 && position.getY(at) < 0.85);
    expect(foot.high - foot.low).toBeCloseTo(0.6, 6);
    expect(head.high - head.low).toBeLessThan(0.5);
    // The copes' tops: tall and short in turn, and no two the same height.
    const tops = new Set<string>();
    for (let at = 0; at < position.count; at += 1) {
      if (position.getY(at) > 0.9) tops.add(position.getY(at).toFixed(4));
    }
    expect(tops.size).toBe(STONE_WALL_COPES);
    const heights = [...tops].map(Number);
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(0.08);
  });

  it('keeps the field wall’s footprint and its seat in the ground, inside a structure’s triangles', () => {
    const footprint = STRUCTURE_FOOTPRINTS.wall;
    expect(span(wall, 0).high).toBeLessThanOrEqual(footprint.x + 1e-6);
    expect(span(wall, 0).low).toBeGreaterThanOrEqual(-footprint.x - 1e-6);
    expect(span(wall, 2).low).toBeCloseTo(footprint.back, 6);
    expect(span(wall, 2).high).toBeCloseTo(footprint.front, 6);
    expect(span(wall, 1).low).toBeCloseTo(-0.5, 6);
    expect(trianglesOf(wall)).toBe(12 + STONE_WALL_COPES * 12);
    expect(trianglesOf(wall)).toBeLessThanOrEqual(REALISTIC_TRIANGLES.structure);
  });

  it('is what the realistic world’s wall wears its stone on', () => {
    const drawn = realisticStructureGeometry('wall', 'stone');
    if (drawn === undefined) throw new Error('a realistic wall wears stone');
    expect(trianglesOf(drawn)).toBe(trianglesOf(wall));
    expect(span(drawn, 1).high).toBeCloseTo(span(wall, 1).high, 6);
    drawn.dispose();
  });
});

describe('the timber fence and the noise barrier, the fence’s second variant in one mesh — #3252', () => {
  const facts = chainLinkFacts(join(SHIPPED, REALISTIC_CHAIN_LINK.model));
  const chainLink = { geometry: facts, wire: aTexture() };
  const fence = (z: number, extra: Partial<ScatterItem>): ScatterItem => ({
    kind: 'fence',
    x: 8,
    y: 0,
    z,
    rotation: 0,
    scale: 1,
    variant: 0,
    ...extra,
  });
  const field = (): Geometry => {
    const plain = realisticStructureGeometry('fence', 'planks');
    if (plain === undefined) throw new Error('a realistic fence wears planks');
    const chained = chainLinkFenceGeometry(plain, facts);
    plain.dispose();
    return chained;
  };
  const partsOf = (geometry: Geometry): number[] =>
    Array.from(geometry.getAttribute(CHAIN_LINK_PART_ATTRIBUTE).array as Float32Array);
  const TIMBER = { boundary: 'timber-fence', variant: 1 } as const;
  const BARRIER = { boundary: 'noise-barrier', variant: 1 } as const;

  it('builds the timber fence head-high in boards and the barrier 3 m in panels, on the fence’s line', () => {
    const like = field();
    const built = builtFenceGeometry(like);
    const parts = partsOf(built);
    const timber = (at: number): boolean => parts[at] === 0;
    const barrier = (at: number): boolean => parts[at] === 1;
    expect(parts.filter((part) => part === 0)).toHaveLength(96 * 3);
    expect(parts.filter((part) => part === 1)).toHaveLength(120 * 3);
    expect(parts).toHaveLength(built.getAttribute('position').count);
    // An instance submits both: inside one structure's triangles.
    expect(trianglesOf(built)).toBe(216);
    expect(trianglesOf(built)).toBeLessThanOrEqual(REALISTIC_TRIANGLES.structure);
    // Every attribute the field fence's mesh carries, so one material draws both meshes.
    expect(Object.keys(built.attributes).sort()).toEqual(Object.keys(like.attributes).sort());
    const footprint = STRUCTURE_FOOTPRINTS.fence;
    for (const which of [timber, barrier]) {
      expect(span(built, 2, which).low).toBeCloseTo(footprint.back, 6);
      expect(span(built, 2, which).high).toBeCloseTo(footprint.front, 6);
      expect(span(built, 0, which).high).toBeLessThanOrEqual(footprint.x + 1e-6);
      expect(span(built, 0, which).low).toBeGreaterThanOrEqual(-footprint.x - 1e-6);
      // Set into the ground, as every field boundary is.
      expect(span(built, 1, which).low).toBeLessThanOrEqual(-0.4);
    }
    expect(span(built, 1, timber).high).toBeCloseTo(1.8, 6);
    expect(span(built, 1, barrier).high).toBeCloseTo(NOISE_BARRIER_METRES + 0.1, 6);
    // The barrier is drawn in its own colours, a colour a vertex: two greys
    // of panel, a tinted band and steel posts.
    const colour = built.getAttribute('color');
    const greens = new Set<string>();
    for (let at = 0; at < colour.count; at += 1) {
      if (barrier(at)) greens.add(colour.getY(at).toFixed(3));
    }
    expect(greens.size).toBe(4);
    like.dispose();
    built.dispose();
  });

  it('draws both in the built fences’ ONE mesh, and only where one stands', () => {
    const belts = new RealisticStructureBelts(new Map(), chainLink);
    const meshes = belts.beltOf('planks')?.meshesOf('fence') ?? [];
    // The field fence with the chain-link folded in, and the built fences.
    expect(meshes).toHaveLength(2);
    const [fields, built] = meshes as [(typeof meshes)[number], (typeof meshes)[number]];
    expect(trianglesOf(built.geometry)).toBe(216);
    belts.update(
      [
        fence(20, {}),
        fence(30, { chainLink: true }),
        fence(40, TIMBER),
        fence(50, BARRIER),
        fence(60, BARRIER),
      ],
      POSE,
    );
    expect([fields.count, built.count]).toEqual([2, 3]);
    // What each instance's material is told: 1, its own vertices' colours
    // (the chain-link, the barrier), or 0, the planks (the field fence, the timber).
    const told = (mesh: (typeof meshes)[number], instance: number): number =>
      mesh.geometry.getAttribute(CHAIN_LINK_SHAPE_ATTRIBUTE).getX(instance);
    expect([told(fields, 0), told(fields, 1)]).toEqual([0, 1]);
    expect([told(built, 0), told(built, 1), told(built, 2)]).toEqual([0, 1, 1]);
    // A frame of field fences alone draws none of it: no instance, so no call and no triangle.
    belts.update([fence(20, {}), fence(30, {})], POSE);
    expect([fields.count, built.count]).toEqual([2, 0]);
    expect([fields.visible, built.visible]).toEqual([true, false]);
    // And the field fence's own mesh is what it was: its triangles, and the chain-link's.
    expect(trianglesOf(fields.geometry)).toBe(trianglesOf(field()));
    belts.dispose();
  });

  it('shows the fence an instance is and folds the other away, by the fold its material runs', () => {
    const program = new GlslProgram(
      `vec3 fold(float ${CHAIN_LINK_PART_ATTRIBUTE}, float ${CHAIN_LINK_SHAPE_ATTRIBUTE}, vec3 transformed) { float vOylChain = 0.0; ${CHAIN_LINK_FOLD_GLSL} return transformed; }`,
    );
    const at = [0.3, 0.8, -1.2];
    const timber = fenceFoldOf({ boundary: 'timber-fence' });
    const barrier = fenceFoldOf({ boundary: 'noise-barrier' });
    // The timber's vertices are part 0, the barrier's part 1.
    expect(program.call('fold', 0, timber, at)).toEqual(at);
    expect(program.call('fold', 1, timber, at)).toEqual([0, 0, 0]);
    expect(program.call('fold', 1, barrier, at)).toEqual(at);
    expect(program.call('fold', 0, barrier, at)).toEqual([0, 0, 0]);
  });

  it('CONTROL: with no chain-link loaded nothing folds, and a built fence is the timber fence alone', () => {
    const belts = new RealisticStructureBelts(new Map());
    const meshes = belts.beltOf('planks')?.meshesOf('fence') ?? [];
    expect(meshes).toHaveLength(2);
    for (const mesh of meshes) {
      expect(mesh.geometry.getAttribute(CHAIN_LINK_PART_ATTRIBUTE)).toBeUndefined();
    }
    expect(trianglesOf((meshes[1] as (typeof meshes)[number]).geometry)).toBe(96);
    belts.update([fence(20, BARRIER)], POSE);
    expect(meshes.map((mesh) => mesh.count)).toEqual([0, 1]);
    belts.dispose();
  });
});
