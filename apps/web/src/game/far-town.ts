// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A free ride's town in the distance, as the page holds it** — #4829.
 *
 * A route plans every building before it is ridden, and `skyline.ts` draws the
 * far ones out of those plans. A free ride plans its buildings as it goes and
 * only those near the rider, so its skyline ended where the same buildings are
 * drawn whole. This is the rest of the town: the walls, the roof and the
 * height of the buildings out to the skyline's own reach, planned in the tile
 * worker (`open-world/far-plans.ts`) and handed over a few at a time.
 *
 * - **It is the only thing a free ride's skyline is drawn from.** A building
 *   keeps the shape it was first given for as long as it is in the distance,
 *   whatever set of near plans arrives meanwhile, so an arriving plan changes
 *   nothing that is drawn.
 * - **Each building has a number** ({@link FootprintPlan.place}), the same in
 *   every plan of the ride, by which `skyline.ts` finds the shape of a
 *   building the mapped buildings' belt draws whole.
 * - **Adding one costs the page a few numbers**: no index is built, and none
 *   is built again when more arrive.
 *
 * Names no coordinate and formats no string (ADR 0004 D).
 */

import type { FootprintPlan, FootprintRole } from './footprint-buildings';

/** Which of a plan's triangles the skyline draws: its walls, its roof and its spire. */
export type SkylineRole = Extract<FootprintRole, 'wall' | 'roof' | 'spire'>;

/** What the skyline reads of a building's plan: the whole of what a far one is. */
export type SkylinePlan = Pick<
  FootprintPlan,
  'centroid' | 'ground' | 'tint' | 'surfaces' | 'paint' | 'cladding'
> & { readonly triangles: Readonly<Record<SkylineRole, Float32Array>> };

/** One building in the distance. */
export interface FarBuilding {
  /** Its number. @see FootprintPlan.place */
  readonly place: number;
  /** Where it is counted from: its middle, or for one mapped in parts its foot's (#4861). */
  readonly x: number;
  readonly z: number;
  /** `skyline.ts` §`skylineTallness` of the whole of it. */
  readonly tallness: number;
  /** How many triangles its shape is. */
  readonly triangles: number;
  readonly plan: SkylinePlan;
}

/** What `plan` is from far off, sharing its triangles and none of the rest of it. */
export function skylinePlanOf(plan: FootprintPlan): SkylinePlan {
  const { centroid, ground, tint, surfaces, paint, cladding, triangles } = plan;
  const { wall, roof, spire } = triangles;
  return { centroid, ground, tint, surfaces, paint, cladding, triangles: { wall, roof, spire } };
}

/** `array`, or a longer copy of it that holds `count`. */
function roomFor<T extends Float64Array | Float32Array | Uint32Array>(array: T, count: number): T {
  if (count <= array.length) return array;
  const longer = new (array.constructor as new (length: number) => T)(array.length * 2);
  longer.set(array);
  return longer;
}

/** The buildings of a free ride's distance, side by side. See the file's header. */
export class FarTown {
  /** How many there are. The lists below are as long or longer, and in one order. */
  count = 0;
  x = new Float64Array(256);
  z = new Float64Array(256);
  tallness = new Float32Array(256);
  triangles = new Uint32Array(256);
  /** The ground each stands on now, which a later plan may put elsewhere ({@link stand}). */
  ground = new Float64Array(256);
  readonly numbers: number[] = [];
  readonly plans: SkylinePlan[] = [];
  readonly #at = new Map<number, number>();

  /** Where the building numbered `place` is in the lists, or `undefined`. */
  at(place: number | undefined): number | undefined {
    return place === undefined ? undefined : this.#at.get(place);
  }

  /** Adds a building. One already here keeps the shape it has. */
  add(building: FarBuilding): void {
    if (this.#at.has(building.place)) return;
    const at = this.count;
    this.count += 1;
    this.x = roomFor(this.x, this.count);
    this.z = roomFor(this.z, this.count);
    this.tallness = roomFor(this.tallness, this.count);
    this.triangles = roomFor(this.triangles, this.count);
    this.ground = roomFor(this.ground, this.count);
    this.#at.set(building.place, at);
    this.numbers[at] = building.place;
    this.plans[at] = building.plan;
    this.x[at] = building.x;
    this.z[at] = building.z;
    this.tallness[at] = building.tallness;
    this.triangles[at] = building.triangles;
    this.ground[at] = building.plan.ground;
  }

  /** Stands the building numbered `place` on ground at `height`, where it is here. */
  stand(place: number, height: number): void {
    const at = this.#at.get(place);
    if (at !== undefined) this.ground[at] = height;
  }

  /** Lets the building numbered `place` go: the last of the lists takes its place in them. */
  drop(place: number): void {
    const at = this.#at.get(place);
    if (at === undefined) return;
    const last = this.count - 1;
    for (const list of [this.x, this.z, this.tallness, this.triangles, this.ground]) {
      list[at] = list[last] as number;
    }
    const moved = this.numbers[last] as number;
    this.numbers[at] = moved;
    this.plans[at] = this.plans[last] as SkylinePlan;
    this.#at.set(moved, at);
    this.#at.delete(place);
    this.numbers.length = last;
    this.plans.length = last;
    this.count = last;
  }

  /** Lets every one go. */
  clear(): void {
    this.count = 0;
    this.numbers.length = 0;
    this.plans.length = 0;
    this.#at.clear();
  }
}
