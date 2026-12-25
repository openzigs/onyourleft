// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The page `composition:look` opens — #4645: one built-in route, its map read
 * from the published archive as a ride reads it, and one frame of it drawn by
 * the shipped renderer at the top realistic rung, with the route's composition
 * or without. `main.ts` is the command, and is what serves it.
 *
 * ⚠️ On a person's own machine only, never in a gate: a picture of a real
 * road is a Produced Work of its map (ADR 0112 D-6.4).
 */

import { compositionFor } from '../../src/game/composed/compositions';
import { retainedFrame } from '../../src/game/frame-testing';
import { mappedTown } from '../../src/game/footprint-buildings';
import { mappedBuildingsOf } from '../../src/game/mapped-buildings';
import type { GameView, SceneFrame } from '../../src/game/port';
import { loadBuiltInPresets } from '../../src/game/presets/presets';
import { REALISTIC_LADDER, type QualitySettings } from '../../src/game/quality';
import { rideWeatherOf, type RideLook } from '../../src/game/ride-sky';
import { seasonOn } from '../../src/game/season';
import { corridorOrigin } from '../../src/game/terrain';
import { loadRealisticWorld, threeGameRenderer } from '../../src/game/three-renderer';
import { routeHemisphere, routeLatitudeMagnitude } from '../../src/game/world';
import {
  planCorridor,
  readCorridorTiles,
  worldCorridorOf,
} from '../../src/game/world-data/corridor';
import { PUBLISHED_BASEMAP_URL } from '../../src/map/basemap';
import { archiveSource, corridorArchiveFrom } from '../../src/world-data/corridor-source';
import { drawCounter } from '../../browser/realistic/draws';
import { raceBotsAhead } from '../../browser/realistic/lap-race';
import { rideFrame } from '../../browser/realistic/frame';
import { plannedTown } from '../../browser/realistic/town';

/** What one picture is of. */
export interface Asked {
  /** Metres along the route. */
  readonly at: number;
  readonly composed: boolean;
  readonly look: RideLook;
  /** `[month, day]`, 1 to 12 and 1 to 31. */
  readonly date: readonly [number, number];
  /** With the largest group ride's riders on the road ahead, as a cost is measured. */
  readonly group?: boolean;
}

/** What one place costs to draw, without the composition and with it. */
export interface Cost {
  readonly calls: readonly [number, number];
  readonly triangles: readonly [number, number];
  /** Items of scenery in the frame. */
  readonly items: readonly [number, number];
  /** GPU milliseconds a frame, every reading, the two drawn turn about. */
  readonly gpu: readonly [readonly number[], readonly number[]];
}

export interface Look {
  readonly length: number;
  readonly view: GameView;
  readonly canvas: HTMLCanvasElement;
  frame(asked: Asked): SceneFrame;
  /** The picture, as a PNG's data URL. */
  show(asked: Asked): Promise<string>;
  cost(asked: Asked, rounds: number): Promise<Cost>;
}

declare global {
  interface Window {
    oylLook?: Look;
  }
}

/** Frames drawn before one is kept: the shadow map, the shade and the textures settle in them. */
const SETTLING_FRAMES = 24;

/** Frames inside one GPU reading: one frame alone is shorter than the timer is steady. */
const TIMED_FRAMES = 6;

/** Every draw this page makes, counted from before the first. */
const counter = drawCounter(WebGL2RenderingContext.prototype);

const nextFrame = (): Promise<number> => new Promise((resolve) => requestAnimationFrame(resolve));

export async function open(preset: string, canvas: HTMLCanvasElement): Promise<Look> {
  const world = await loadRealisticWorld();
  if (!world.loaded) throw new Error('the realistic world did not load');
  const card = (await loadBuiltInPresets()).find(({ route }) => route.id === `preset:${preset}`);
  if (card === undefined) throw new Error(`no built-in route is called ${preset}`);
  const { profile } = card.route;
  const origin = corridorOrigin(profile);
  const plan = planCorridor(profile.positions, []);
  if (plan === undefined) throw new Error('the route has no corridor');
  const read = await readCorridorTiles({
    plan,
    archive: corridorArchiveFrom(archiveSource(PUBLISHED_BASEMAP_URL)),
    signal: new AbortController().signal,
    progress: () => undefined,
    streetNames: true,
  });
  if (read.kind !== 'read') throw new Error(`the map was not read: ${read.kind}`);
  const corridor = worldCorridorOf(preset, origin, read.tiles, read.features);
  const { land, plans, urban } = plannedTown({ profile, origin, corridor }, []);
  const town = {
    corridor,
    land,
    buildings: mappedBuildingsOf(plans),
    lots: mappedTown(corridor, plans, urban),
  };
  const composition = await compositionFor(card.route.id);
  const rung = REALISTIC_LADDER[0] as QualitySettings;
  const view = threeGameRenderer.create(canvas, rung);
  view.resize(canvas.clientWidth, canvas.clientHeight);
  const frame = ({ at, composed, look, group }: Asked): SceneFrame => {
    const weather = rideWeatherOf(look);
    return {
      ...rideFrame({
        profile,
        origin,
        distance: at,
        elapsed: 0,
        rung,
        groundCover: true,
        pacerOff: true,
        town,
        ...(group === true ? { race: { bots: raceBotsAhead(at), riderHit: undefined } } : {}),
        ...(composed && composition !== undefined ? { composition } : {}),
      }),
      ...(weather === undefined ? {} : { weather }),
    };
  };
  return {
    length: profile.totalDistance,
    view,
    canvas,
    frame,
    async show(asked) {
      const [month, day] = asked.date;
      view.setSeason(
        seasonOn(
          { year: 2026, month, day },
          routeHemisphere(profile),
          routeLatitudeMagnitude(profile),
          false,
        ),
      );
      const drawn = frame(asked);
      for (let count = 0; count < SETTLING_FRAMES; count += 1) {
        view.render(drawn);
        await nextFrame();
      }
      view.render(drawn);
      return canvas.toDataURL('image/png');
    },
    async cost(asked, rounds) {
      const frames = [false, true].map((composed) => retainedFrame(frame({ ...asked, composed })));
      const calls: number[] = [];
      const triangles: number[] = [];
      for (const drawn of frames) {
        for (let count = 0; count < SETTLING_FRAMES; count += 1) {
          view.render(drawn);
          await nextFrame();
        }
        counter.takeCalls();
        counter.takeTriangles();
        view.render(drawn);
        calls.push(counter.takeCalls());
        triangles.push(Math.round(counter.takeTriangles()));
      }
      const gl = canvas.getContext('webgl2');
      const timer = gl?.getExtension('EXT_disjoint_timer_query_webgl2') as {
        readonly TIME_ELAPSED_EXT: number;
        readonly GPU_DISJOINT_EXT: number;
      } | null;
      const gpu: [number[], number[]] = [[], []];
      for (let round = 0; gl != null && timer !== null && round < rounds; round += 1) {
        // Turn about, and which goes first too, so a drift of the clock falls on both.
        for (const which of round % 2 === 0 ? ([0, 1] as const) : ([1, 0] as const)) {
          const drawn = frames[which] as SceneFrame;
          for (let count = 0; count < 4; count += 1) {
            view.render(drawn);
            await nextFrame();
          }
          const query = gl.createQuery();
          gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
          for (let count = 0; count < TIMED_FRAMES; count += 1) view.render(drawn);
          gl.endQuery(timer.TIME_ELAPSED_EXT);
          while (gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE) !== true) await nextFrame();
          if (gl.getParameter(timer.GPU_DISJOINT_EXT) !== true) {
            const nanoseconds = gl.getQueryParameter(query, gl.QUERY_RESULT) as number;
            gpu[which].push(nanoseconds / 1e6 / TIMED_FRAMES);
          }
          gl.deleteQuery(query);
        }
      }
      const both = <T>(each: readonly T[]): readonly [T, T] => [each[0] as T, each[1] as T];
      return {
        calls: both(calls),
        triangles: both(triangles),
        items: both(frames.map(({ scatter }) => scatter.length)),
        gpu,
      };
    },
  };
}

const canvas = document.querySelector('canvas');
if (canvas !== null) {
  window.oylLook = await open(new URLSearchParams(location.search).get('preset') ?? '', canvas);
}
