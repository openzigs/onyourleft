// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The capture build's film cameras — #4937: a shot with a camera of its own,
 * instead of the ride camera (`camera.ts` §`cameraRig`).
 *
 * ## Who says what
 *
 * A shot is DATA the capture tool hands the page before the app loads
 * (`tools/capture/render-film.ts`, {@link CAPTURE_SHOT_KEY}); the shots
 * themselves are the film's script, `tools/capture/scripts/film.ts`. This
 * module turns one, the ride's second and the frame the ride just built into
 * where the camera is, and into why it may not be there ({@link filmFault}).
 * The view draws through its lens and does the averaging
 * (`three-renderer.ts` §`FilmGate`).
 *
 * ## ⚠️ In the capture build and no other
 *
 * {@link captureFilm} answers `undefined` before it reads anything in a build
 * whose Vite mode is not `capture-scene.ts` §`CAPTURE_MODE`, and the bundler
 * then drops the rest of this module. `tools/capture/capture-stays-out.ts`
 * fails a product build that carries {@link CAPTURE_SHOT_KEY}, which is the
 * one name the code cannot do without, as it does for the scenes.
 *
 * ## A film camera is a {@link CameraPose}
 *
 * Everything the view leaves out of a frame it leaves out by the frame's own
 * camera, so {@link poseFor} writes the film camera AS one: the pose whose
 * `cameraRig` is that eye and that target. The scenery is then the film
 * camera's, not the ride's.
 */

import {
  CAMERA_ABOVE_METRES,
  CAMERA_BEHIND_METRES,
  NEAR_PLANE_METRES,
  type RigPoint,
} from './camera';
import { RIDER_HALF_WIDTH_METRES, RIDER_HEIGHT_METRES, UPPER_BODY_PIVOT } from './bicycle';
import { isBuiltKind } from './buildings';
import { HOUSE_MODELS } from './house-models';
import { groundHeightReader } from './landform';
import { insideRing, plansNear, squaredToRing } from './mapped-buildings';
import { sceneryReach } from './near-field';
import type { CameraPose, FilmExposure, FilmLens, SceneFrame } from './port';
import { CAPTURE_MODE } from './capture-scene';
// ⚠️ A type alone: a value shared with the renderer's chunk would keep the film's light in a product build.
import type { FilmSunPlace } from './film-light';
import type { ScatterItem } from './scatter';
import { groundedFootprintOf, STRUCTURE_FOOTPRINTS } from './settlements';
import type { CorridorPoint, RoadCorridor } from './terrain';

/**
 * Where the capture tool leaves the shot on the page. Also the mark a build
 * that carries this module is found by (`tools/capture/capture-stays-out.ts`
 * §`CAPTURE_FILM_MARKS`, which mirrors it).
 */
export const CAPTURE_SHOT_KEY = 'oyl-capture-film:shot';

/**
 * A place, in metres.
 *
 * - from `rider`: {@link along} the road from the rider (ahead is more),
 *   {@link across} it from the rider's own line (their right is more), and
 *   {@link up} from the road there. It follows the road, as a camera car does,
 *   so a camera ten metres ahead is round the bend and not in the hedge.
 * - from `road`: {@link along} is the route's own distance, {@link across} is
 *   from the middle of the road, and {@link up} from the ground there. It is
 *   found once, as the shot opens, and stands still. The road must be built
 *   there by then, or no frame of the shot may be filmed.
 */
export interface FilmPlace {
  readonly from: 'rider' | 'road';
  readonly along: number;
  readonly across: number;
  readonly up: number;
}

/** Where the camera is and what it looks at, at {@link share} of the shot. */
export interface FilmKey {
  /** 0 at the shot's first frame, 1 at its last. */
  readonly share: number;
  readonly eye: FilmPlace;
  readonly target: FilmPlace;
}

/** How the camera moves along its path: at one speed, or out of and into a rest. */
export type FilmEase = 'linear' | 'in' | 'out' | 'in-out';

/** A camera shot, as a scene script names it. */
export interface FilmShot {
  /** The second of the ride the shot opens at, and how long it is. */
  readonly from: number;
  readonly seconds: number;
  /** The path and the target: one key holds still, more are a smooth line through each. */
  readonly keys: readonly FilmKey[];
  readonly ease: FilmEase;
  /** The lens, as a camera's: its length in millimetres on a 36 mm wide frame. */
  readonly millimetres: number;
  /**
   * Its f-number: what is not as far away as the target is out of focus.
   * Absent, everything is sharp, as at a distance it would be.
   */
  readonly aperture?: number | undefined;
  /**
   * How much lighter the frame is than the ride is drawn, in stops: −1 is half
   * the light. It is taken before the tones are pressed into the picture, so a
   * sky it brings down has its own colours in it again. Absent, the ride's own.
   */
  readonly stops?: number | undefined;
  /**
   * How far behind the rider the road and what stands by it is built, metres:
   * for a shot that looks back, which the ride camera never does. Absent, the
   * ride's own (`terrain.ts` §`VIEW_BEHIND_METRES`).
   */
  readonly behindMetres?: number | undefined;
  /**
   * The film's own light, and where its sun stands in this shot
   * (`film-light.ts`) — #4962. Absent, the ride's own sky.
   */
  readonly golden?: FilmSunPlace | undefined;
  /**
   * The rider is left out of the picture, and so is their shadow — #4971: for a
   * figure drawn elsewhere to be laid where they are. The ride is ridden and
   * the camera placed as if they were there. Absent, they are in it.
   */
  readonly riderLeftOut?: true | undefined;
}

/** The width of the frame {@link FilmShot.millimetres} is of: a full-frame camera's. */
export const FILM_GATE_MILLIMETRES = 36;

/**
 * How long before its shot opens the camera already stands where it will open,
 * seconds — #4971. The ride's soft shade is worked out round the camera, a
 * piece a frame, and turned to over `stored-light.ts` §`LIGHT_TURN_SECONDS`. A
 * camera put there as the shot opened had that in the shot: `park-plate`'s
 * first second grew 2.6 % brighter.
 */
export const FILM_STANDS_SECONDS = 3;

/** The nearest a camera may come to the ground, metres. */
export const FILM_GROUND_CLEAR_METRES = 0.12;

/**
 * How much further than its near plane reaches a camera is kept from a rider,
 * metres: what of a knee or an elbow is outside the box they are taken to fill.
 */
export const FILM_RIDER_CLEAR_METRES = 0.1;

/** `share` of the way through a shot, as the camera's {@link FilmEase} has it. */
export function eased(ease: FilmEase, share: number): number {
  const at = Math.min(1, Math.max(0, share));
  switch (ease) {
    case 'linear':
      return at;
    case 'in':
      return at * at;
    case 'out':
      return at * (2 - at);
    case 'in-out':
      return at * at * at * (at * (6 * at - 15) + 10);
  }
}

/**
 * The value at `at` of the smooth line through `values`, each at its place in
 * `shares`: a cubic whose slope at a key is the one from the key before to the
 * key after, so the camera passes a key without a corner. Two keys are a
 * straight line. Held before the first and after the last.
 */
export function through(shares: readonly number[], values: readonly number[], at: number): number {
  const last = shares.length - 1;
  const share = (index: number): number => shares[index] as number;
  const value = (index: number): number => values[index] as number;
  if (last === 0 || at <= share(0)) return value(0);
  if (at >= share(last)) return value(last);
  let from = 0;
  while (share(from + 1) <= at) from += 1;
  const slope = (index: number): number => {
    const before = Math.max(0, index - 1);
    const after = Math.min(last, index + 1);
    return (value(after) - value(before)) / (share(after) - share(before));
  };
  const span = share(from + 1) - share(from);
  const t = (at - share(from)) / span;
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    value(from) * (2 * t3 - 3 * t2 + 1) +
    slope(from) * span * (t3 - 2 * t2 + t) +
    value(from + 1) * (3 * t2 - 2 * t3) +
    slope(from + 1) * span * (t3 - t2)
  );
}

/** The road at a distance: where its middle is, and its right. */
interface RoadPlace extends RigPoint {
  readonly rightX: number;
  readonly rightZ: number;
}

/** The right of the road at point `index`, across the points either side of it. */
function rightAt(
  centre: readonly CorridorPoint[],
  index: number,
): { readonly x: number; readonly z: number } {
  const before = centre[Math.max(0, index - 1)] as CorridorPoint;
  const after = centre[Math.min(centre.length - 1, index + 1)] as CorridorPoint;
  const dx = after.x - before.x;
  const dz = after.z - before.z;
  const length = Math.hypot(dx, dz) || 1;
  return { x: -dz / length, z: dx / length };
}

/**
 * The road at `along`, between the corridor's points. ⚠️ Its right turns
 * smoothly from one point to the next, not at each: a camera three metres off
 * the road would otherwise jump sideways at every point of a bend.
 */
export function roadAt(corridor: RoadCorridor, along: number): RoadPlace {
  const { centre } = corridor;
  let index = 0;
  while (index < centre.length - 2 && (centre[index + 1] as CorridorPoint).along <= along) {
    index += 1;
  }
  const from = centre[index] as CorridorPoint;
  const to = centre[Math.min(index + 1, centre.length - 1)] as CorridorPoint;
  const span = to.along - from.along;
  const share = span > 0 ? Math.min(1, Math.max(0, (along - from.along) / span)) : 0;
  const here = rightAt(centre, index);
  const next = rightAt(centre, Math.min(index + 1, centre.length - 1));
  const x = here.x + (next.x - here.x) * share;
  const z = here.z + (next.z - here.z) * share;
  const length = Math.hypot(x, z) || 1;
  return {
    x: from.x + (to.x - from.x) * share,
    y: from.y + (to.y - from.y) * share,
    z: from.z + (to.z - from.z) * share,
    rightX: x / length,
    rightZ: z / length,
  };
}

/** How far along the road, and across it, a point is: the nearest place on its middle line. */
export function alongRoad(
  corridor: RoadCorridor,
  point: { readonly x: number; readonly z: number },
  near: number,
): { readonly along: number; readonly across: number } {
  const { centre } = corridor;
  let best = { along: near, across: 0 };
  let nearest = Number.POSITIVE_INFINITY;
  for (let index = 0; index + 1 < centre.length; index += 1) {
    const from = centre[index] as CorridorPoint;
    const to = centre[index + 1] as CorridorPoint;
    // Where a road passes itself, the pass being ridden and no other.
    if (to.along < near - RIDER_SOUGHT_METRES || from.along > near + RIDER_SOUGHT_METRES) continue;
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const span = dx * dx + dz * dz;
    const share =
      span > 0
        ? Math.min(1, Math.max(0, ((point.x - from.x) * dx + (point.z - from.z) * dz) / span))
        : 0;
    const offX = point.x - (from.x + dx * share);
    const offZ = point.z - (from.z + dz * share);
    const off = Math.hypot(offX, offZ);
    if (off >= nearest) continue;
    nearest = off;
    const length = Math.sqrt(span) || 1;
    best = {
      along: from.along + (to.along - from.along) * share,
      across: (offX * -dz + offZ * dx) / length,
    };
  }
  return best;
}

/** How far either side of where the rider should be their marker is looked for. */
const RIDER_SOUGHT_METRES = 30;

/**
 * The pose whose `camera.ts` §`cameraRig` is an eye at `eye` looking at
 * `target`. ⚠️ A camera looking straight down has no heading: the target must
 * be off to one side by more than a hand.
 */
export function poseFor(eye: RigPoint, target: RigPoint): CameraPose {
  const dx = target.x - eye.x;
  const dz = target.z - eye.z;
  const range = Math.hypot(dx, dz);
  if (!(range > 0.1)) throw new Error('a film camera cannot look straight down');
  const headingX = dx / range;
  const headingZ = dz / range;
  return {
    x: eye.x + headingX * CAMERA_BEHIND_METRES,
    y: eye.y - CAMERA_ABOVE_METRES,
    z: eye.z + headingZ * CAMERA_BEHIND_METRES,
    headingX,
    headingZ,
    targetAheadMetres: range - CAMERA_BEHIND_METRES,
    eyeRoadY: eye.y - CAMERA_ABOVE_METRES,
    targetRoadY: target.y,
  };
}

/** The lens of `shot` at a target `focusMetres` away, on a frame `aspect` wide for its height. */
export function filmLens(shot: FilmShot, focusMetres: number, aspect: number): FilmLens {
  const high = FILM_GATE_MILLIMETRES / aspect;
  return {
    fieldOfViewDegrees: 2 * Math.atan(high / 2 / shot.millimetres) * (180 / Math.PI),
    focusMetres,
    // Half the opening's width, which is the length over the f-number.
    apertureMetres: shot.aperture === undefined ? 0 : shot.millimetres / shot.aperture / 2 / 1000,
    light: 2 ** (shot.stops ?? 0),
  };
}

/**
 * How far from the eye the corners of its near plane are, metres, for `lens`
 * on a frame `aspect` wide for its height: nothing nearer than this is sure to
 * be drawn whole.
 */
export function nearReach(lens: FilmLens, aspect: number): number {
  const up = Math.tan((lens.fieldOfViewDegrees * Math.PI) / 360);
  return NEAR_PLANE_METRES * Math.hypot(1, up, up * aspect);
}

/**
 * Why no camera whose near plane reaches `reach` ({@link nearReach}) may be at
 * `eye` in `frame`, in words, or `undefined`: under the ground, inside a
 * building, from map data or placed by us, or where it would cut one or a
 * rider open. What the near plane would cut of the scenery the view says
 * itself, from the shapes it draws (`port.ts` §`GameView.filmCut`); it hides a
 * mapped building that is cut and does not say so, so those are asked here.
 *
 * ⚠️ No message says where: a place on a built-in road is a real one, and the
 * tool prints these.
 */
export function filmFault(frame: SceneFrame, eye: RigPoint, reach: number): string | undefined {
  const ground = groundHeightReader(frame.terrain.mesh)(eye.x, eye.z);
  const road = roadHeightUnder(frame.corridor, eye);
  const under = Math.max(Number.isNaN(ground) ? -Infinity : ground, road ?? -Infinity);
  if (eye.y < under + FILM_GROUND_CLEAR_METRES) return 'the camera is in the ground';
  const mapped = frame.mappedBuildings?.buildings;
  let building = Number.POSITIVE_INFINITY;
  if (mapped !== undefined) {
    plansNear(mapped, eye.x, eye.z, reach, (index) => {
      const plan = mapped.plans[index];
      if (plan === undefined) return;
      const top = plan.ground + (mapped.height[mapped.foot[index] ?? index] ?? 0);
      const { footprint } = plan;
      const beside = insideRing(footprint, eye.x, eye.z)
        ? 0
        : Math.sqrt(squaredToRing(footprint, eye.x, eye.z));
      building = Math.min(building, Math.hypot(beside, Math.max(0, eye.y - top)));
    });
  }
  for (const item of frame.scatter) building = Math.min(building, fromPlaced(item, eye));
  if (building <= 0) return 'the camera is inside a building';
  if (building < reach) return 'the camera is against a building';
  for (const marker of frame.markers) {
    if (fromRider(marker, eye) < reach + FILM_RIDER_CLEAR_METRES) {
      return `the camera is against a rider (${marker.kind})`;
    }
  }
  return undefined;
}

/**
 * How far `eye` is from the box of a building we placed (`settlements.ts`),
 * metres, nought inside it: its kind's outline, or its house model's (#1566),
 * which the realistic world may draw instead and which is longer. Of anything
 * else, no distance at all.
 */
function fromPlaced(item: ScatterItem, eye: RigPoint): number {
  if (!isBuiltKind(item.kind)) return Number.POSITIVE_INFINITY;
  const cos = Math.cos(item.rotation);
  const sin = Math.sin(item.rotation);
  const dx = (eye.x - item.x) / item.scale;
  const dz = (eye.z - item.z) / item.scale;
  // Into the item's own frame, as `near-field.ts` §`intrudes` turns it out of it.
  const x = dx * cos - dz * sin;
  const z = dx * sin + dz * cos;
  const { top } = sceneryReach(item.kind, 'realistic');
  const model = item.house === undefined ? undefined : HOUSE_MODELS[item.house];
  const over = Math.max(0, (eye.y - item.y) / item.scale - Math.max(top, model?.height ?? 0));
  let nearest = Number.POSITIVE_INFINITY;
  for (const outline of [STRUCTURE_FOOTPRINTS[item.kind], groundedFootprintOf(item)]) {
    if (outline === undefined) continue;
    const beside = Math.max(0, Math.abs(x) - outline.x);
    const along = Math.max(0, outline.back - z, z - outline.front);
    nearest = Math.min(nearest, Math.hypot(beside, along, over));
  }
  return nearest * item.scale;
}

/** Half a bicycle's length, near enough: a rider is longer than they are wide. */
const BICYCLE_HALF_LENGTH_METRES = 0.85;

/**
 * How far `eye` is from a rider and their bicycle, metres: from the box they
 * fill, leaning as they do in a bend (`port.ts` §`RiderMarker.lean`), and from
 * the upper body's part of it, which is held more upright from the hips up.
 */
function fromRider(marker: SceneFrame['markers'][number], eye: RigPoint): number {
  const dx = eye.x - marker.x;
  const dz = eye.z - marker.z;
  const along = Math.max(
    0,
    Math.abs(dx * marker.headingX + dz * marker.headingZ) - BICYCLE_HALF_LENGTH_METRES,
  );
  const inBox = (at: Leaning, top: number): number =>
    Math.hypot(
      along,
      Math.max(0, Math.abs(at.across) - RIDER_HALF_WIDTH_METRES),
      Math.max(0, -at.up, at.up - top),
    );
  const bicycle = leaning(
    { across: dz * marker.headingX - dx * marker.headingZ, up: eye.y - marker.y },
    marker.lean,
  );
  const hips = UPPER_BODY_PIVOT.y;
  const body = leaning({ ...bicycle, up: bicycle.up - hips }, marker.bodyLean);
  return Math.min(inBox(bicycle, RIDER_HEIGHT_METRES), inBox(body, RIDER_HEIGHT_METRES - hips));
}

/** A place beside a rider: to their right, and up, metres. */
interface Leaning {
  readonly across: number;
  readonly up: number;
}

/** `at` as something that leans `radians` to the right has it, about the line they are measured from. */
function leaning({ across, up }: Leaning, radians: number): Leaning {
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { across: across * cos - up * sin, up: across * sin + up * cos };
}

/** The road's height under `eye`, if it is over the carriageway. */
function roadHeightUnder(corridor: RoadCorridor, eye: RigPoint): number | undefined {
  let found: number | undefined;
  for (const point of corridor.centre) {
    if (Math.hypot(point.x - eye.x, point.z - eye.z) < ROAD_HALF_WIDTH_METRES) {
      found = Math.max(found ?? -Infinity, point.y);
    }
  }
  return found;
}

/** `terrain.ts` §`ROAD_WIDTH_METRES`, halved. */
const ROAD_HALF_WIDTH_METRES = 3.5;

/** Where one draw of a film frame is taken from. @see filmSample */
export interface FilmSample {
  /** Across the lens, in halves of its opening: right and up, inside the unit circle. */
  readonly lensX: number;
  readonly lensY: number;
  /** Across a pixel, in pixels from its middle: this is what smooths an edge. */
  readonly pixelX: number;
  readonly pixelY: number;
}

/** The two steps of the plane's own golden ratio, and its next two: how each draw is set apart from the last. */
const SAMPLE_STEPS = [
  0.7548776662466927, 0.5698402909980532, 0.8191725133961645, 0.6710436067037893,
];

/**
 * Where draw `index` of a film frame is taken from. The draws are spread evenly
 * over the lens and over the pixel however many are taken, and each is far
 * from the one before, so that what the shutter smears and what the lens blurs
 * do not line up. ⚠️ No chance in it: the same draw is the same place on
 * every run.
 */
export function filmSample(index: number): FilmSample {
  const spread = (step: number): number => (0.5 + (index + 1) * (SAMPLE_STEPS[step] as number)) % 1;
  const turn = 2 * Math.PI * spread(0);
  const out = Math.sqrt(spread(1));
  return {
    lensX: out * Math.cos(turn),
    lensY: out * Math.sin(turn),
    pixelX: spread(2) - 0.5,
    pixelY: spread(3) - 0.5,
  };
}

/**
 * How far to slide the picture, in pixels right and down, so that a camera
 * moved `rightMetres` and `upMetres` across its lens still sees what is
 * `focusMetres` away in the same place: that is what is in focus.
 */
export function focusSlide(
  lens: FilmLens,
  rightMetres: number,
  upMetres: number,
  heightPixels: number,
): { readonly x: number; readonly y: number } {
  const pixelsPerMetre =
    heightPixels / (2 * lens.focusMetres * Math.tan((lens.fieldOfViewDegrees * Math.PI) / 360));
  return { x: -rightMetres * pixelsPerMetre, y: upMetres * pixelsPerMetre };
}

/**
 * What a figure drawn elsewhere has to be drawn by, to be laid over the shot —
 * #4971. ⚠️ Every one of them is a length or an angle within the shot. None
 * says where on the road it is: a place on a built-in road is a real one, and
 * the tool prints these.
 */
export interface FilmMeasures {
  /** The camera's height over the road there, or, standing beside the road, over the ground. */
  readonly heightMetres: number;
  /** From the camera to what it looks at, and that place's own height. */
  readonly distanceMetres: number;
  readonly aimHeightMetres: number;
  /** How far up from level it looks, degrees: less than nought is down. */
  readonly tiltDegrees: number;
  /** For a camera that rides along, how far ahead of the rider it is, and to their right. */
  readonly rides: { readonly aheadMetres: number; readonly rightMetres: number } | undefined;
  readonly millimetres: number;
  readonly aperture: number | undefined;
  /** How much the lens takes in from side to side, and from top to bottom. */
  readonly acrossDegrees: number;
  readonly downDegrees: number;
  /** The shot's own sun, and how far to the right it is of where the camera looks: 180 is behind it. */
  readonly sun: { readonly heightDegrees: number; readonly rightDegrees: number } | undefined;
}

/** The same turn, taken the shorter way round, degrees. */
function halfTurn(degrees: number): number {
  return degrees - 360 * Math.round(degrees / 360);
}

/** What a frame of a shot is drawn with, and why it may not be, if it may not. */
export interface FilmedFrame {
  readonly camera: CameraPose;
  readonly lens: FilmLens;
  /** The riders in the picture. @see FilmShot.riderLeftOut */
  readonly markers: SceneFrame['markers'];
  readonly measures: FilmMeasures;
  readonly fault: string | undefined;
}

/** One shot, being filmed. */
export class CaptureFilm {
  readonly #shot: FilmShot;
  /** Where each `road` place of the shot was found, by key and part: kept from its first frame on. */
  readonly #stood = new Map<string, RigPoint>();
  /** Whether one of them is on road that is not built. @see FilmPlace */
  #offTheRoad = false;
  #startedAtMs: number | undefined;
  /** Whether it has opened, and is not only standing ready. @see FILM_STANDS_SECONDS */
  #open = false;

  constructor(shot: FilmShot) {
    this.#shot = shot;
  }

  /** @see FilmShot.behindMetres */
  get behindMetres(): number | undefined {
    return this.#shot.behindMetres;
  }

  /** The ride started at `nowMs`, on the clock {@link frame} is asked by. */
  start(nowMs: number): void {
    this.#startedAtMs = nowMs;
    this.#open = false;
  }

  /**
   * The camera on `frame`, `nowMs` on the ride's clock, or `undefined` until
   * {@link FILM_STANDS_SECONDS} before the shot opens, when the ride is drawn
   * by its own camera. From then until it opens it stands as at its opening.
   */
  frame(
    frame: SceneFrame,
    riderAlong: number,
    nowMs: number,
    aspect: number,
  ): FilmedFrame | undefined {
    if (this.#startedAtMs === undefined) return undefined;
    // A hair early, so the shot's first moment is not lost to a rounding.
    const into = (nowMs - this.#startedAtMs) / 1000 - this.#shot.from;
    if (into < -FILM_STANDS_SECONDS - 1e-6) return undefined;
    const rider = frame.markers.find((marker) => marker.kind === 'rider');
    if (rider === undefined) return undefined;
    // Found again on every frame until it opens: the road there may not be built yet.
    if (!this.#open) {
      this.#stood.clear();
      this.#offTheRoad = false;
      this.#open = into >= -1e-6;
    }
    const on = alongRoad(frame.corridor, rider, riderAlong);
    const share = eased(this.#shot.ease, into / this.#shot.seconds);
    const eye = this.#place('eye', frame, on, share);
    const target = this.#place('target', frame, on, share);
    const range = Math.hypot(target.x - eye.x, target.y - eye.y, target.z - eye.z);
    const lens = filmLens(this.#shot, range, aspect);
    return {
      camera: poseFor(eye, target),
      lens,
      markers:
        this.#shot.riderLeftOut === true
          ? frame.markers.filter((marker) => marker !== rider)
          : frame.markers,
      measures: this.#measures(eye, target, range, share, lens, aspect),
      fault: this.#offTheRoad
        ? 'a place of the shot is on road that is not built'
        : filmFault(frame, eye, nearReach(lens, aspect)),
    };
  }

  #measures(
    eye: RigPoint,
    target: RigPoint,
    range: number,
    share: number,
    lens: FilmLens,
    aspect: number,
  ): FilmMeasures {
    const { keys, golden, millimetres, aperture } = this.#shot;
    const on = (of: (key: FilmKey) => number): number =>
      through(
        keys.map((key) => key.share),
        keys.map(of),
        share,
      );
    const [x, z] = [target.x - eye.x, target.z - eye.z];
    const degrees = 180 / Math.PI;
    const up = Math.tan(lens.fieldOfViewDegrees / degrees / 2);
    return {
      heightMetres: on(({ eye: place }) => place.up),
      distanceMetres: range,
      aimHeightMetres: on(({ target: place }) => place.up),
      tiltDegrees: Math.atan2(target.y - eye.y, Math.hypot(x, z)) * degrees,
      rides: keys.every((key) => key.eye.from === 'rider')
        ? {
            aheadMetres: on(({ eye: place }) => place.along),
            rightMetres: on(({ eye: place }) => place.across),
          }
        : undefined,
      millimetres,
      aperture,
      acrossDegrees: 2 * Math.atan(up * aspect) * degrees,
      downDegrees: lens.fieldOfViewDegrees,
      sun:
        golden === undefined
          ? undefined
          : {
              heightDegrees: golden.elevationDegrees,
              // Where the camera looks by the compass: the world's x runs west and its z north.
              rightDegrees: halfTurn(golden.bearingDegrees - Math.atan2(-x, z) * degrees),
            },
    };
  }

  #place(
    part: 'eye' | 'target',
    frame: SceneFrame,
    rider: { readonly along: number; readonly across: number },
    share: number,
  ): RigPoint {
    const { keys } = this.#shot;
    const shares = keys.map((key) => key.share);
    const places = keys.map((key, index) => {
      const place = key[part];
      if (place.from === 'road') return this.#standing(`${part}${String(index)}`, frame, place);
      return onRoad(frame.corridor, rider.along + place.along, rider.across + place.across, place);
    });
    const on = (axis: 'x' | 'y' | 'z'): number =>
      through(
        shares,
        places.map((place) => place[axis]),
        share,
      );
    return { x: on('x'), y: on('y'), z: on('z') };
  }

  /** A `road` place: found on the shot's first frame, and the same ever after. */
  #standing(name: string, frame: SceneFrame, place: FilmPlace): RigPoint {
    const known = this.#stood.get(name);
    if (known !== undefined) return known;
    const { centre } = frame.corridor;
    const [first, last] = [centre[0], centre.at(-1)] as [CorridorPoint, CorridorPoint];
    // `roadAt` answers with the end of the road for a place past it.
    if (place.along < first.along || place.along > last.along) this.#offTheRoad = true;
    const road = onRoad(frame.corridor, place.along, place.across, { up: 0 });
    const ground = groundHeightReader(frame.terrain.mesh)(road.x, road.z);
    const onTheRoad = Math.abs(place.across) <= ROAD_HALF_WIDTH_METRES;
    const found = {
      ...road,
      y: (onTheRoad || Number.isNaN(ground) ? road.y : ground) + place.up,
    };
    this.#stood.set(name, found);
    return found;
  }
}

/** A place `across` the road from its middle at `along`, and `up` from it. */
function onRoad(
  corridor: RoadCorridor,
  along: number,
  across: number,
  { up }: { readonly up: number },
): RigPoint {
  const road = roadAt(corridor, along);
  return { x: road.x + road.rightX * across, y: road.y + up, z: road.z + road.rightZ * across };
}

/** Where the tool leaves the shot, and which draws the next frame is: the page's own window. */
export interface CaptureFilmTarget {
  [CAPTURE_SHOT_KEY]?: FilmShot | undefined;
  /** Which draws of a film frame the next animation frame is; absent, none. */
  __oylCaptureExposure?: FilmExposure | undefined;
  /** The film frame the last of its draws finished: `three-renderer.ts` §`FilmGate`. */
  __oylCaptureNegative?: (() => Uint8Array | undefined) | undefined;
}

/**
 * The film this page was asked for, or `undefined` — always, outside the
 * capture build. ⚠️ The mode is read inline and first, as
 * `capture-scene.ts` §`captureSceneFromHash` reads it, so the bundler drops
 * this module from every other build.
 */
export function captureFilm(
  target: CaptureFilmTarget = globalThis as CaptureFilmTarget,
): CaptureFilm | undefined {
  if (import.meta.env.MODE !== CAPTURE_MODE) return undefined;
  const shot = captureShot(target);
  return shot === undefined ? undefined : new CaptureFilm(shot);
}

/** The shot this page was asked to film, as the tool left it. @see captureFilm for the mode */
export function captureShot(
  target: CaptureFilmTarget = globalThis as CaptureFilmTarget,
): FilmShot | undefined {
  if (import.meta.env.MODE !== CAPTURE_MODE) return undefined;
  return target[CAPTURE_SHOT_KEY];
}

/** Which draws of a film frame the next animation frame is. @see captureFilm for the mode */
export function captureExposure(
  target: CaptureFilmTarget = globalThis as CaptureFilmTarget,
): FilmExposure | undefined {
  if (import.meta.env.MODE !== CAPTURE_MODE) return undefined;
  return target.__oylCaptureExposure;
}

/** Hand the tool the way to read a finished film frame. @see captureFilm for the mode */
export function publishNegative(
  read: (() => Uint8Array | undefined) | undefined,
  target: CaptureFilmTarget = globalThis as CaptureFilmTarget,
): void {
  if (import.meta.env.MODE !== CAPTURE_MODE) return;
  target.__oylCaptureNegative = read;
}
