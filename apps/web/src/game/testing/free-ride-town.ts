// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A made-up town ridden towards as a free ride rides — #4829: the map held as
 * the area reader holds it, the 3 × 3 blocks round the rider; the tiles of the
 * road ahead, and the buildings round the rider, asked of the real tile planner
 * (`open-world/tile-planner.ts`) as `open-world/session.ts` asks; and the real
 * worker's handler behind it, each message copied as a thread copies it and
 * answered only when the test says so, so what arrives while the rider rides
 * arrives while they ride.
 */

import {
  altitudeMetres,
  positionAt,
  routeProfile,
  type RoutePoint,
  type RouteProfile,
} from '@onyourleft/domain';
import {
  columnAtLongitude,
  localMetres,
  rowAtLatitude,
  tileBox,
  TILES_AT_Z15,
  type Box,
  type BuildingFeature,
  type CorridorFrame,
  type TileId,
} from '@onyourleft/map-features';

import type { MappedBuildings } from '../mapped-buildings';
import { OPEN_WORLD_BUILDINGS_REPLAN_METRES } from '../open-world/tile-buildings';
import type { TileBlockFeatures } from '../open-world/tile-plan';
import {
  createTilePlanner,
  tilePlanWorkerCore,
  type TilePlanner,
  type TilePlanReply,
  type TilePlanRequest,
  type TilePlanWorkerLike,
} from '../open-world/tile-planner';
import { PLAN_AHEAD_METRES } from '../open-world/tiles-ahead';
import type { WorldCorridor } from '../world-data/corridor';

/** A made-up town and the road to it: `urban-fixtures.ts`' own shape. */
interface TownFixture {
  readonly profile: RouteProfile;
  readonly origin: CorridorFrame & { readonly elevation: number };
  readonly corridor: WorldCorridor;
}

export interface FreeRideOptions {
  /** How high the road is, metres, `along` it: level by default. */
  readonly climb?: (along: number) => number;
  /** The ride's seed, which its hills are drawn from: 7 by default. */
  readonly seed?: number;
}

/** How long the first view of the road is, and how often it is another: `rolling.ts`'. */
const VIEW_AHEAD_METRES = 2_000;
const VIEW_TRIM_METRES = 1_000;

interface View {
  readonly number: number;
  /** Where along the road it starts. */
  readonly from: number;
  readonly profile: RouteProfile;
}

export class FreeRide {
  readonly planner: TilePlanner;
  /** Every reply the page has been handed, in order. */
  readonly replies: TilePlanReply[] = [];
  /** Every message the page has sent. */
  readonly asked: TilePlanRequest[] = [];
  readonly #waiting: TilePlanRequest[] = [];
  readonly #worker: TilePlanWorkerLike;
  readonly #core = tilePlanWorkerCore();
  readonly #town: TownFixture;
  readonly #climb: (along: number) => number;
  readonly #seed: number;
  /** The town's map by block: each block's own features, the same object every time. */
  readonly #blocks = new Map<string, TileBlockFeatures>();
  #held = '';
  #view: View | undefined;
  #last:
    | { readonly view: number; readonly tiles: number; readonly x: number; readonly z: number }
    | undefined;

  constructor(town: TownFixture, options: FreeRideOptions = {}) {
    this.#town = town;
    this.#climb = options.climb ?? (() => 10);
    this.#seed = options.seed ?? 7;
    this.#worker = {
      postMessage: (message) => {
        this.asked.push(message);
        this.#waiting.push(structuredClone(message));
      },
      terminate: () => undefined,
      onmessage: null,
      onerror: null,
    };
    this.planner = createTilePlanner({ frame: town.origin, make: () => this.#worker });
  }

  get buildings(): MappedBuildings | undefined {
    return this.planner.buildings;
  }

  /** Rides to `along`, asking as the session asks, and has the worker answer at most `answers` messages. */
  rideTo(along: number, answers: number): void {
    const view = this.#viewAt(along);
    const position = positionAt(view.profile, along - view.from);
    this.#hold(position);
    const tiles = new Map<string, TileId>();
    for (let ahead = 0; ahead <= PLAN_AHEAD_METRES; ahead += 25) {
      const tile = tileOf(positionAt(view.profile, along + ahead - view.from));
      tiles.set(`${String(tile.x)}/${String(tile.y)}`, tile);
    }
    this.planner.want([...tiles.values()]);
    const planned = [...this.planner.plans()].length;
    const { x, z } = localMetres(this.#town.origin, position.longitude, position.latitude);
    const last = this.#last;
    if (
      planned > 0 &&
      (last === undefined ||
        last.view !== view.number ||
        last.tiles !== planned ||
        Math.hypot(x - last.x, z - last.z) >= OPEN_WORLD_BUILDINGS_REPLAN_METRES)
    ) {
      this.#last = { view: view.number, tiles: planned, x, z };
      this.planner.planBuildings({
        profile: view.profile,
        x,
        z,
        scenery: { seed: this.#seed, origin: view.from },
      });
    }
    this.answer(answers);
  }

  /** Has the worker answer the next `most` messages that have an answer. */
  answer(most: number): void {
    for (let answered = 0; answered < most;) {
      const message = this.#waiting.shift();
      if (message === undefined) return;
      const answer = this.#core.handle(message);
      if (answer === undefined) continue;
      answered += 1;
      const reply = structuredClone(answer.reply, { transfer: answer.transfer });
      this.replies.push(reply);
      this.#worker.onmessage?.({ data: reply });
    }
  }

  #viewAt(along: number): View {
    const number = Math.floor((along + VIEW_TRIM_METRES / 2) / VIEW_TRIM_METRES);
    if (this.#view?.number === number) return this.#view;
    const { profile } = this.#town;
    const start = Math.max(0, number * VIEW_TRIM_METRES - VIEW_TRIM_METRES);
    const end = Math.min(profile.totalDistance, number * VIEW_TRIM_METRES + VIEW_AHEAD_METRES);
    const points: RoutePoint[] = [];
    for (let at = start; at <= end; at += 10) {
      points.push({
        position: positionAt(profile, at),
        elevation: altitudeMetres(this.#climb(at)),
      });
    }
    this.#view = { number, from: start, profile: routeProfile(points) };
    return this.#view;
  }

  /** Holds the 3 × 3 blocks round `position`, as `world-data/area.ts` holds them. */
  #hold(position: { readonly latitude: number; readonly longitude: number }): void {
    const tile = tileOf(position);
    const [x, y] = [tile.x >> 1, tile.y >> 1];
    const centre = blockKey(x, y);
    if (centre === this.#held) return;
    this.#held = centre;
    const held = new Map<string, TileBlockFeatures>();
    for (let across = -1; across <= 1; across += 1) {
      for (let down = -1; down <= 1; down += 1) {
        held.set(blockKey(x + across, y + down), this.#block(x + across, y + down));
      }
    }
    this.planner.hold(held);
  }

  #block(x: number, y: number): TileBlockFeatures {
    const known = this.#blocks.get(blockKey(x, y));
    if (known !== undefined) return known;
    const { corridor, origin } = this.#town;
    const tiles = [0, 1].flatMap((across) =>
      [0, 1].map((down): TileId => ({ z: 15, x: 2 * x + across, y: 2 * y + down })),
    );
    const boxes = tiles.map((tile) => tileBox(origin, tile));
    const block: TileBlockFeatures = {
      buildings: corridor.buildings.filter((building) => {
        const middle = middleOf(building);
        return boxes.some(
          ({ minX, maxX, minZ, maxZ }) =>
            middle.x >= minX && middle.x < maxX && middle.z >= minZ && middle.z < maxZ,
        );
      }),
      landUse: corridor.landUse,
      tiles: tiles.map((tile, at) => ({
        tile,
        streets: corridor.streets
          .filter(({ line }) => meets(line, boxes[at] as Box))
          .map((street) => ({ ...street, oneway: 'no', access: 'open', isLink: false })),
      })),
    };
    this.#blocks.set(blockKey(x, y), block);
    return block;
  }
}

const blockKey = (x: number, y: number): string => `${String(x)}/${String(y)}`;

function tileOf({
  latitude,
  longitude,
}: {
  readonly latitude: number;
  readonly longitude: number;
}): TileId {
  const [x, y] = [Math.floor(columnAtLongitude(longitude)), Math.floor(rowAtLatitude(latitude))];
  if (x < 0 || y < 0 || x >= TILES_AT_Z15 || y >= TILES_AT_Z15) throw new Error('off the map');
  return { z: 15, x, y };
}

/** Whether `line`'s box and `box` meet. */
function meets(line: Float32Array, { minX, maxX, minZ, maxZ }: Box): boolean {
  const across = line.filter((_, at) => at % 2 === 0);
  const down = line.filter((_, at) => at % 2 === 1);
  return (
    Math.min(...across) < maxX &&
    Math.max(...across) >= minX &&
    Math.min(...down) < maxZ &&
    Math.max(...down) >= minZ
  );
}

function middleOf({ rings }: BuildingFeature): { readonly x: number; readonly z: number } {
  const ring = rings[0] ?? new Float32Array(0);
  let [x, z] = [0, 0];
  for (let at = 0; at + 1 < ring.length; at += 2) {
    x += ring[at] as number;
    z += ring[at + 1] as number;
  }
  return { x: (2 * x) / ring.length, z: (2 * z) / ring.length };
}
