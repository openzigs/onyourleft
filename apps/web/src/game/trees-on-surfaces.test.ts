// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **No tree or shrub stands on anything a person walks, rides or drives on**
 * — #4631. The owner, 2026-12-22: trees are sometimes drawn standing in
 * walkways or in roads.
 *
 * Every ride of `trees-on-surfaces-rides-testing.ts` is ridden a frame every
 * 100 m through the real `scene.ts` §`sceneFrame`, and every tree and shrub
 * of every frame is measured against every surface the same frame draws
 * (`trees-on-surfaces-testing.ts`, whose header says which trees, which
 * source and which surfaces). The rides are town fixtures with map data,
 * routes over the procedural world — an out-and-back, a lollipop, a lapped
 * circuit, a hairpin, a road that crosses itself — and the synthetic preset
 * files; `open-world/trees-on-surfaces.test.tsx` rides the open world.
 *
 * ## What is held
 *
 * - **Zero trunks on a surface, or within `walked-ground.ts`
 *   §`TRUNK_CLEAR_METRES` (0.75 m) of its edge**, for every source and every
 *   surface, on every ride.
 * - **For every source, derived from the sources themselves**: the count is
 *   of every tree a frame carries whoever placed it; a planted tree no
 *   placer owns is `unknown` and fails; every source must show on some ride,
 *   and every surface be drawn on one; and the product's own files are read
 *   for any that names a tree's kind and is not listed here as a placer or
 *   as something that only reads one.
 * - **No foliage at head height over any surface**, in either world, but a
 *   street's own tree over its own pavement, which is bounded.
 * - **The rule is what does it**: left off (`SceneInput.walkedGroundOff`),
 *   the suburb with sidewalks counts the 37 trunks that were on its
 *   sidewalks and cycleway before #4631.
 * - **Moved or dropped, never popped**: no tree any frame draws stands where
 *   any later frame draws a footway, and the suburb keeps its trees.
 *
 * ⚠️ Both worlds draw ONE arrangement (ADR 0026 D-3): a frame's trees are the
 * same items whether the stylised or the realistic world draws them, so where
 * a trunk stands is checked once, and only the foliage is checked per world.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { FootwayPiece } from './footway-surfaces';
import { PAVEMENT_WIDTH_METRES } from './streets';
import { lowBranchesOver } from './tree-reach-testing';
import { CENSUS_RIDES, type CensusRide } from './trees-on-surfaces-rides-testing';
import {
  bySource,
  censusFrame,
  censusOf,
  clearToTheKerb,
  distanceToPieces,
  onSurfaces,
  SURFACE_NAMES,
  totalOn,
  TREE_SOURCES,
  treeKey,
  treesIn,
  type Census,
} from './trees-on-surfaces-testing';
import { TRUNK_CLEAR_METRES } from './walked-ground';

/** How far apart the census's frames are, in metres: scenery is in view from 400 m ahead. */
const STEP_METRES = 100;

/** A ride's census, taken once however many cases read it. */
const taken = new Map<string, Census>();

function censusFor(ride: CensusRide, ruleOff = false): Census {
  const key = `${ride.name}${ruleOff ? ' (rule off)' : ''}`;
  let census = taken.get(key);
  if (census === undefined) {
    const input = ride.input();
    census = censusOf(
      ruleOff ? { ...input, walkedGroundOff: true } : input,
      ride.from ?? 0,
      ride.to ?? input.profile.totalDistance,
      STEP_METRES,
    );
    taken.set(key, census);
  }
  return census;
}

/** The ride #4631 was found on. */
const SUBURB = CENSUS_RIDES[0] as CensusRide;

describe.each(CENSUS_RIDES)('$name — #4631', (ride) => {
  it('stands no tree or shrub of any source on any surface, or within a trunk’s clearance of one', () => {
    const census = censusFor(ride);
    const on = onSurfaces(census, TRUNK_CLEAR_METRES);
    for (const source of TREE_SOURCES) {
      for (const surface of SURFACE_NAMES) {
        expect(on[source][surface], `${source} on ${surface}`).toBe(0);
      }
    }
    expect(totalOn(on)).toBe(0);
    // Not for want of trees, of a source, or of a surface to stand on.
    const sources = bySource(census);
    expect(census.trees.size).toBeGreaterThan(50);
    for (const source of ride.sources) expect(sources[source], source).toBeGreaterThan(0);
    for (const surface of ride.surfaces) expect(census.drawn.has(surface), surface).toBe(true);
    // And none planted by a placer the census was not told of.
    expect(sources.unknown).toBe(0);
  });

  it('has no foliage at head height over any surface, in either world, but a street’s own tree over its pavement', () => {
    const census = censusFor(ride);
    for (const world of ['stylised', 'realistic'] as const) {
      const others = lowBranchesOver(census, world, (tree) => tree.source !== 'street-trees.ts');
      expect([...others.keys()], world).toEqual([]);
      // A village's street tree stands a metre behind its pavement, its crown
      // over the back of it: no more than 0.6 m of the pavement's 2 m, so
      // 1.4 m is clear under it (0.21 m to 0.49 m measured).
      const verge = lowBranchesOver(
        census,
        world,
        (tree) => tree.source === 'street-trees.ts' && !tree.onItsPavement,
      );
      expect(
        [...verge.keys()].filter((surface) => surface !== 'pavement'),
        world,
      ).toEqual([]);
      expect(PAVEMENT_WIDTH_METRES - (verge.get('pavement')?.furthest ?? 0), world).toBeGreaterThan(
        1.4,
      );
    }
  });
});

describe('the rides between them — #4631', () => {
  it('show every source there is, so none is counted on no ride', () => {
    const shown = new Set(CENSUS_RIDES.flatMap((ride) => ride.sources));
    expect([...shown].sort()).toEqual(TREE_SOURCES.filter((source) => source !== 'unknown').sort());
  });

  it('draw every surface there is, so none is measured against on no ride', () => {
    const drawn = new Set(CENSUS_RIDES.flatMap((ride) => ride.surfaces));
    expect([...drawn].sort()).toEqual([...SURFACE_NAMES].sort());
  });
});

/**
 * Every file of the game that names a tree's or a shrub's kind in its code,
 * and what it does with one. A PLACER makes trees, and each is a source the
 * census names (`trees-on-surfaces-testing.ts` §`TREE_SOURCES`); the others
 * read, draw, size or clear what a placer made.
 *
 * ⚠️ A new file that names a kind fails the case below until it is put here,
 * which is the moment to ask whether it places trees: if it does, it is a
 * source, and its trees are counted as `unknown` (and fail) until the census
 * is told how to know them.
 */
const NAMES_A_TREE_KIND: Readonly<Record<string, 'places' | 'reads'>> = {
  'scatter.ts': 'places',
  'street-trees.ts': 'places',
  'town-trees.ts': 'places',
  'lot-gardens.ts': 'places',
  // The species grown in code, the shapes and what each kind is drawn as.
  'grown-trees.ts': 'reads',
  'realistic-assets.ts': 'reads',
  'realistic-budget.ts': 'reads',
  'scenery-models.ts': 'reads',
  'scenery-plan.ts': 'reads',
  'stylised-shapes.ts': 'reads',
  'three-renderer.ts': 'reads',
  // What keeps an item clear of something, or cuts it from the near field.
  'near-field.ts': 'reads',
  'scene.ts': 'reads',
  'settlements.ts': 'reads',
};

/** Every product file under `directory`, as a path from it: no test, and no test support. */
function productFiles(directory: string, under = ''): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(join(directory, under), { withFileTypes: true })) {
    const path = under === '' ? entry.name : `${under}/${entry.name}`;
    if (entry.isDirectory()) files.push(...productFiles(directory, path));
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$|-testing\.tsx?$/.test(entry.name)) {
      files.push(path);
    }
  }
  return files;
}

describe('the sources of trees and shrubs — #4631', () => {
  it('are the files that place one: every file naming a tree’s kind is listed as placing or reading', () => {
    const naming = productFiles(import.meta.dirname)
      .filter((file) =>
        /'tree-broadleaf'|'tree-conifer'|'shrub'/.test(
          readFileSync(join(import.meta.dirname, file), 'utf8'),
        ),
      )
      .sort();
    expect(naming).toEqual(Object.keys(NAMES_A_TREE_KIND).sort());
    const placers = Object.keys(NAMES_A_TREE_KIND).filter(
      (file) => NAMES_A_TREE_KIND[file] === 'places',
    );
    expect(placers.sort()).toEqual(TREE_SOURCES.filter((source) => source !== 'unknown').sort());
  });

  it('are found wherever a frame carries their trees, not on the one list they share today', () => {
    // A tree handed over on a field of its own is counted like any other.
    const ride = CENSUS_RIDES.find((each) => each.name === 'a circuit, lapped') as CensusRide;
    const frame = censusFrame(ride.input(), 0);
    const counted = treesIn(frame).length;
    expect(counted).toBeGreaterThan(50);
    const elsewhere = {
      ...frame,
      aNewPlacersTrees: [{ kind: 'tree-broadleaf', x: 1, y: 0, z: 2 }],
    };
    expect(treesIn(elsewhere)).toHaveLength(counted + 1);
  });
});

describe('the suburb with sidewalks, with #4631’s rule left off — the control', () => {
  it('counts the trunks that stood on its sidewalks and its cycleway: 37, of two sources', () => {
    const on = onSurfaces(censusFor(SUBURB, true), 0);
    expect(on['town-trees.ts'].footway).toBe(24);
    expect(on['town-trees.ts'].cycleway).toBe(10);
    expect(on['lot-gardens.ts'].cycleway).toBe(3);
    expect(totalOn(on)).toBe(37);
    // And 41 within a trunk's clearance.
    expect(totalOn(onSurfaces(censusFor(SUBURB, true), TRUNK_CLEAR_METRES))).toBe(41);
  });

  it('had foliage at head height over its footways, its cycleway and a park’s path, in both worlds', () => {
    // ⚠️ #4640: the realistic world's were 26 and 18 until its trees were
    // made again. A count is of the SHAPES — a street's tree and a garden's
    // maple and birch stand on clearer stems than the grown lime and field
    // maple did — and the stylised world's shapes are the ones they were.
    // #4876: the stylised cycleway's were 18 until a path's line ended at the
    // road's edge: the last tree was over the end of it that no frame drew.
    const counted = { stylised: [26, 17, 2], realistic: [25, 17, 2] } as const;
    for (const world of ['stylised', 'realistic'] as const) {
      const low = lowBranchesOver(censusFor(SUBURB, true), world);
      expect(low.get('footway')?.trees, world).toBe(counted[world][0]);
      expect(low.get('cycleway')?.trees, world).toBe(counted[world][1]);
      expect(low.get('park-path')?.trees, world).toBe(counted[world][2]);
    }
  });
});

describe('moved or left out, and the street not bare — #4631', () => {
  it('keeps the suburb its trees: 892 of 918, its planted ones 118 of 140', () => {
    const before = censusFor(SUBURB, true);
    const after = censusFor(SUBURB);
    expect(before.trees.size).toBe(918);
    // ⚠️ 891 until #4640, whose trees have other outlines below head height
    // (`walked-ground.ts` §`LOW_REACH_METRES`, measured again): one tree of
    // the woods and hedgerows that was in leaf over a path is not. The rule
    // is #4631's, unmoved.
    expect(after.trees.size).toBe(892);
    const was = bySource(before);
    const is = bySource(after);
    // The street's verge trees: 41 stood on or at a footway, and 23 of those
    // are moved behind it; where a sidewalk, a cycleway and a house's wall
    // leave no ground between them, 18 are left out.
    expect(was['town-trees.ts']).toBe(120);
    expect(is['town-trees.ts']).toBe(102);
    expect(was['lot-gardens.ts']).toBe(20);
    expect(is['lot-gardens.ts']).toBe(16);
    // The woods and hedgerows: 4 of 778, in leaf over a path or the road (5 until #4640).
    expect(was['scatter.ts'] - is['scatter.ts']).toBe(4);
  });

  it('moves trees rather than only dropping them: some stand where none stood with the rule off', () => {
    const before = censusFor(SUBURB, true);
    const after = censusFor(SUBURB);
    const moved = [...after.trees.keys()].filter((key) => !before.trees.has(key));
    expect(moved.length).toBeGreaterThan(15);
    // Every one of them a planted tree, still its placer's.
    for (const key of moved) {
      expect(['town-trees.ts', 'lot-gardens.ts']).toContain(after.trees.get(key)?.source);
    }
  });

  it('never draws a tree where a LATER frame draws a footway: none is cleared as the rider nears', () => {
    // A footway is drawn within 200 m of the rider and a tree from 400 m
    // ahead. So a rule that read the ribbons a frame has in reach would draw
    // a far tree where it was planted and take it away as its sidewalk came
    // into view under it: every frame's own count nought, and a tree gone in
    // front of the rider. This asks of every tree ANY frame drew whether it
    // stands on a ribbon ANY frame drew.
    const ridden = (ruleOff: boolean): number => {
      const input = ruleOff ? { ...SUBURB.input(), walkedGroundOff: true } : SUBURB.input();
      const ribbons = new Set<FootwayPiece>();
      const trees = new Map<string, { x: number; z: number }>();
      for (let distance = 500; distance <= 1_700; distance += 50) {
        const frame = censusFrame(input, distance);
        for (const piece of frame.footways) if (piece.kind !== 'crossing') ribbons.add(piece);
        for (const tree of treesIn(frame)) trees.set(treeKey(tree), tree);
      }
      expect(ribbons.size).toBeGreaterThan(3);
      expect(trees.size).toBeGreaterThan(500);
      let on = 0;
      for (const tree of trees.values()) {
        if (distanceToPieces(ribbons, tree.x, tree.z) < TRUNK_CLEAR_METRES) on += 1;
      }
      return on;
    };
    expect(ridden(false)).toBe(0);
    // The control: with the rule off the same question finds them.
    expect(ridden(true)).toBeGreaterThan(30);
  });
});

describe('a city’s street tree on its own pavement — #4631', () => {
  it('is left where its street planted it, with 2 m and more to walk between it and the kerb', () => {
    const ride = CENSUS_RIDES.find((each) => each.name === 'a city street') as CensusRide;
    const census = censusFor(ride);
    const own = [...census.trees.values()].filter((tree) => tree.onItsPavement);
    expect(own.length).toBeGreaterThan(0);
    // Its trunk's edge to the carriageway's: 2.25 m measured.
    expect(clearToTheKerb(census)).toBeGreaterThan(2);
  });
});
