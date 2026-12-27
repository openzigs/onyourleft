// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Capture mode — #3152: the real app, ridden by a scripted rider, for the
 * demo video's frame-by-frame render (`tools/capture/`, epic #3151).
 *
 * ## Where it is switched on
 *
 * A query on the game's own route, beside the simulated rider's
 * (`simulated-rider.ts`), and nowhere a rider is shown it:
 *
 *     #/game?capture=route-hud
 *
 * read only in the capture tool's own build ({@link CAPTURE_MODE}). In any
 * other build — every release — the query is read by nothing, the scenes
 * are not in the bundle, and the product build fails if they are
 * (`tools/capture/capture-stays-out.ts`), so a link carrying it opens an
 * ordinary ride: the review of PR #3160.
 *
 * The scene names a script of power, cadence and heart rate
 * ({@link CAPTURE_SCENES}); the rider still chooses the route and presses
 * *Ride*. The capture tool imports a synthetic route first and steps the
 * page's clocks (`tools/capture/capture-clock.ts`); this module never reads a
 * clock of its own, so the same ride is the same frames.
 *
 * ## Why it is harmless even in the capture build
 *
 * A capture ride IS a simulated ride: `GameView.tsx` §`useSimulatedRide`
 * builds it with no trainer port, no room, no rooms and no Delivery round,
 * so nothing is written to a machine, recorded, saved or posted, by the
 * ports' absence. #4937: a scene with a {@link CaptureScene.room} rides in one
 * that is a script inside the page and reaches no instance (`capture-room.ts`).
 * `capture-wiring.test.tsx` holds that, after
 * `simulated-rider-wiring.test.tsx`. What it adds is that the readings move
 * as a ride's do and that the HUD is the one a rider sees: no simulated mark
 * on the stage, and the recorder's figures (Moving, the ride so far,
 * Calories) worked out in memory by `capture-recording.ts` from the same
 * readings. A screenshot of a capture shows invented numbers; so does any
 * screenshot a developer edits, and the video it is for carries its own
 * captions (#3156).
 *
 * ⚠️ Nothing here is a reading from a device. These are a script's numbers,
 * which is why the mode exists only in a build made to film it.
 */

import { buildGhostTrack, watts, type GhostTrack } from '@onyourleft/domain';
import type { KitColour, RiderBody } from '@onyourleft/store';

import type { FilmMeasures } from './capture-film';
import type { PreferenceStorage } from './hud/announce-preference';
import type { LapRaceChoice } from './lap-race/choice';
import type { WayPress } from './open-world/junction-choice';
import type { GameSensors } from './sensors';
import type { SimulatedRider } from './simulated-rider';

/** One point of a scene's script: the readings at `second` of the ride. */
export interface CaptureKey {
  readonly second: number;
  readonly watts: number;
  /** Revolutions a minute. */
  readonly cadence: number;
  /** Beats a minute. */
  readonly heartRate: number;
}

/**
 * What every scene's {@link CaptureScene.id} starts with — #3153, the review
 * of PR #3160. `tools/capture/capture-stays-out.ts` finds the scene table in a
 * chunk by this, never by a scene's name: names such as `delivery` and
 * `lap-race` are words the product bundle carries anyway.
 *
 * @unwired the mark is written out in every scene's id rather than built from
 * this, so the bundler keeps it literal; the build's check mirrors it in
 * Node, and `capture-stays-out.test.ts` holds the two to each other.
 */
export const CAPTURE_SCENE_MARK = 'oyl-capture-scene:';

/**
 * A scripted press, on the ride's own clock — #3153. Each is taken once, in
 * order, at the first frame at or after its {@link second} where it can be:
 *
 * - `throw`: *Throw* toward the next house (`delivery/throw-input.ts`), at
 *   the instant a parcel thrown then would land on its step, as a rider aims,
 *   so a script written in seconds lands where the seed put the houses;
 * - `turn` (#3154): at the next junction of a free ride, once its prompt is
 *   up and its choice still open, the press that takes the way `press` names
 *   (`open-world/junction-choice.ts`), as the HUD's turn buttons press it —
 *   one a junction, so a second waits for the junction after;
 * - `item`: *Use item* in a lap race (`lap-race/ride-race.ts` §`askRaceItem`),
 *   once the rider holds one from a pick-up (a quarter of the way round a lap
 *   is the first, `@onyourleft/domain` §`PICK_UP_FRACTIONS`).
 */
export type CaptureCue =
  | { readonly kind: 'throw'; readonly second: number }
  | { readonly kind: 'item'; readonly second: number }
  | { readonly kind: 'turn'; readonly second: number; readonly press: WayPress };

/**
 * A built-in workout ridden in the game — #3153: its Ride screen address
 * (`workouts/built-in-ride.ts` §`builtInRideFromQuery`, the query of
 * `#/ride?workout=built-in:<id>&length=&intensity=`), from {@link fromSeconds}
 * in, at {@link thresholdWatts}. The capture's trainer is the script's: it
 * holds the target, so the power read is the target (`capture-workout.ts`).
 */
export interface CaptureWorkoutScene {
  readonly query: string;
  readonly fromSeconds: number;
  readonly thresholdWatts: number;
}

/** Where a scripted rider of a {@link CaptureRoomScene} is, at {@link second} of the ride. */
export interface CaptureRoomKey {
  readonly second: number;
  /** Along the road from the capture's rider: ahead is more. */
  readonly metres: number;
}

/** One of the other riders in a scene's room — #4937, `capture-room.ts`. */
export interface CaptureRoomRider {
  /** Their seat, from 1: the HUD calls seat 1 *Rider 2*. */
  readonly seat: number;
  /** Where they are, in rising seconds. They come into the room at the first. */
  readonly keys: readonly CaptureRoomKey[];
}

/** #4937: the scripted group-ride room a scene is ridden in. @see CaptureRoomRider */
export interface CaptureRoomScene {
  readonly riders: readonly CaptureRoomRider[];
}

/**
 * What the rider sets on the picker before the ride — #4937: a control by its
 * label, and a key pressed in it so many times, as a rider at a keyboard does.
 * The capture tool presses them all before *Ride*; a shot of the picker films
 * them (`tools/capture/scripts/film.ts` §`FilmScene.picker`).
 */
export interface CaptureSetup {
  readonly label: string;
  readonly key: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';
  readonly times: number;
}

/** A scene the capture tool can ask for by name. */
export interface CaptureScene {
  /** {@link CAPTURE_SCENE_MARK} and the scene's name, written out in full. */
  readonly id: string;
  /**
   * The script, in rising {@link CaptureKey.second}s from nought. Between two
   * keys each reading moves in a straight line; after the last it holds.
   */
  readonly keys: readonly CaptureKey[];
  /**
   * #3153: the built-in route the scene opens the game on — a level
   * (`level:<id>`) or a circuit (`circuit:<id>`), as `#/game?route=` names
   * it — with the name its *Ride* button reads; #3154: a name alone for a
   * card the game chooses itself, the open world's. Absent, the capture
   * tool's own synthetic route (`tools/capture/capture-args.ts`).
   */
  readonly route?: { readonly id?: string | undefined; readonly name: string } | undefined;
  /**
   * #3154: the scene rides the open world, from the start the capture
   * command names (`capture-free-ride.ts` §`captureOpenWorldStart`), with
   * every street shown by a placeholder name (§`captureStreetName`).
   */
  readonly openWorld?: boolean | undefined;
  /**
   * #4937: the scene rides a built-in route whose map is read from the
   * basemap, which the capture command must have a local copy of.
   */
  readonly mapped?: boolean | undefined;
  /**
   * #3153: how far along the road the ride starts, metres — a simulated
   * ride's own start (`simulated-rider.ts` §`startMetres`), so a scene is
   * not a minute of riding to its first house. Absent, the start line.
   */
  readonly startMetres?: number | undefined;
  /**
   * #3153: the seed of the scene's Delivery round or lap race, which in every
   * other ride is drawn from `crypto.getRandomValues` at the press
   * (`delivery/targets.ts` §`drawRoundSeed`, `lap-race/ride-race.ts`
   * §`drawRaceSeed`). Only a capture can set one: this table is the only
   * place it comes from, and only the capture tool's build reads it.
   */
  readonly seed?: number | undefined;
  /** #3153: the scripted presses. @see CaptureCue */
  readonly cues?: readonly CaptureCue[] | undefined;
  /** #3153: the lap race the scene rides on its circuit, against seeded bots. */
  readonly lapRace?: LapRaceChoice | undefined;
  /** #3153: the built-in workout the scene rides. */
  readonly workout?: CaptureWorkoutScene | undefined;
  /** #3153: the pacer the scene rides with, at this many W/kg (`pacer-choice.ts`). */
  readonly pacer?: { readonly wattsPerKilogram: number } | undefined;
  /** #3153: whether the scene races the rider's own best — {@link captureGhostTrack}, never a recording. */
  readonly ghost?: boolean | undefined;
  /** #4937: the group ride's room the scene is ridden in, joined from the room panel. */
  readonly room?: CaptureRoomScene | undefined;
  /** #4937: what the rider sets before *Ride*. */
  readonly setup?: CaptureSetup | undefined;
}

/**
 * Where the `climb` scene starts on the capture's synthetic route, metres —
 * #3223: a kilometre up its first rise, where the road is already over 5 %
 * and steepening (`tools/capture/capture-args.ts` §`captureRouteGpx`;
 * `video-script.test.ts` holds the script's trainer scene to it).
 */
export const CAPTURE_CLIMB_START_METRES = 1_000;

/**
 * Where the scenes in the park start, metres round its loop — #4962: before a
 * stretch, nearly level and with trees close on both sides, that is longer
 * than any of their shots is.
 */
export const CAPTURE_PARK_START_METRES = 800;

/**
 * Where the group ride starts, metres round the same loop — #4977: an easy
 * curve and then the long straight before the lap line, ridden towards the
 * blue half of the clear sky from first to last. From where #4971 had it the
 * riders went towards the dark half, and a clear day looked overcast.
 *
 * ⚠️ Two things hold it here, and `capture-room.test.ts` has both. Further back
 * the line a group rides (`racing-line.ts`) goes out to the edge's paint in a
 * bend. Further on, the shot crosses the lap line, and a lap begun part of the
 * way round is told on screen as one ridden at hundreds of kilometres an hour.
 */
export const CAPTURE_GROUP_START_METRES = 9_120;

/** #4962: what every scene in the park rides. Its map is read from the basemap. */
const PARK_RIDE = {
  route: { id: 'preset:central-park', name: 'Central Park loop' },
  mapped: true,
} as const;

/**
 * The scenes, by the name the capture tool asks for. The numbers are a fit
 * amateur's, chosen rather than measured.
 *
 * - `route-hud`: a route ride with the full HUD (#3152), a steady build to a
 *   hard minute and an easing off, so every panel has something moving;
 *   since #3223 the efforts go on to 150 s, so a scene written from two
 *   minutes in (the script's *Worlds*) does not film one held reading.
 * - `climb` (#3223): the synthetic route from {@link CAPTURE_CLIMB_START_METRES},
 *   on its steepest rise, the rider digging in as the road stiffens: power
 *   and heart rate up, cadence down, the effort a climb asks of a rider.
 * - `delivery` (#3153): the first built-in level (`delivery/levels/`), its
 *   round from a fixed seed, throwing at each house as it comes into reach.
 * - `lap-race` (#3153): a built-in circuit (`circuits/data/`) against five
 *   seeded bots, no instance, with an item used twice; since #3198 at the
 *   bots' own pace, in the group.
 * - `workout` (#3153): a tailored built-in workout, from just before its
 *   warm-up ends, so the first block change is in frame.
 * - `pacer` (#3153): beside the pacer, racing a bundled synthetic best.
 * - `free-ride` (#3154): the open world from the command's start, taking the
 *   left at the first junction and the right at the next.
 * - `park` (#4937): the built-in Central Park loop, at a pace a film camera
 *   can keep up with. It needs a local copy of the map, as `free-ride` does,
 *   and no street's name is painted on its road.
 * - `pacer-gap` (#4937): with the pacer at the pace set on the picker, held,
 *   then lost and caught again, so the gap opens and closes. In the park
 *   since #4962.
 * - `group-ride` (#4937): a group ride in a scripted room, at the draft
 *   strength set on the room panel: up to three riders' wheels, two more
 *   joining from behind, and the one on the front pulling off to the back, so
 *   that the rider is in the middle of the group from first to last (#4971).
 *   In the park since #4962.
 */
export const CAPTURE_SCENES: Readonly<Record<string, CaptureScene>> = {
  'route-hud': {
    id: 'oyl-capture-scene:route-hud',
    keys: [
      { second: 0, watts: 170, cadence: 82, heartRate: 118 },
      { second: 5, watts: 215, cadence: 88, heartRate: 131 },
      { second: 12, watts: 285, cadence: 94, heartRate: 149 },
      { second: 18, watts: 320, cadence: 97, heartRate: 158 },
      { second: 26, watts: 240, cadence: 90, heartRate: 155 },
      { second: 40, watts: 205, cadence: 86, heartRate: 141 },
      // #3223: on past the first minute, as a ride's efforts are.
      { second: 60, watts: 235, cadence: 89, heartRate: 146 },
      { second: 80, watts: 270, cadence: 92, heartRate: 153 },
      { second: 100, watts: 220, cadence: 87, heartRate: 150 },
      { second: 120, watts: 250, cadence: 90, heartRate: 152 },
      { second: 135, watts: 290, cadence: 94, heartRate: 159 },
      { second: 150, watts: 240, cadence: 89, heartRate: 156 },
    ],
  },
  climb: {
    id: 'oyl-capture-scene:climb',
    // #3223: a rider on a 5 % climb: harder as it bites, the legs slowing
    // to a grind and the heart rate rising behind the effort.
    keys: [
      { second: 0, watts: 240, cadence: 88, heartRate: 140 },
      { second: 4, watts: 285, cadence: 85, heartRate: 144 },
      { second: 9, watts: 325, cadence: 80, heartRate: 150 },
      { second: 14, watts: 345, cadence: 77, heartRate: 156 },
      { second: 20, watts: 330, cadence: 78, heartRate: 160 },
    ],
    startMetres: CAPTURE_CLIMB_START_METRES,
  },
  delivery: {
    id: 'oyl-capture-scene:delivery',
    keys: [
      { second: 0, watts: 210, cadence: 86, heartRate: 124 },
      { second: 10, watts: 250, cadence: 90, heartRate: 138 },
      { second: 40, watts: 230, cadence: 88, heartRate: 142 },
    ],
    route: { id: 'level:morning-round', name: 'Morning Round' },
    startMetres: 680,
    // Chosen from the first two dozen for a round whose first two houses
    // come in the first 40 s and whose obstacles the straight line misses.
    seed: 9,
    cues: [0, 6, 12, 18, 24, 30, 36, 42].map((second) => ({ kind: 'throw' as const, second })),
  },
  'lap-race': {
    id: 'oyl-capture-scene:lap-race',
    // #3198: about 2.8 W/kg at the default 71 kg, the `brisk` bots' own, so
    // the rider sits in the group on its draft rather than riding away from
    // it, as 4 W/kg did within five seconds of Go.
    keys: [
      { second: 0, watts: 200, cadence: 88, heartRate: 128 },
      { second: 10, watts: 205, cadence: 90, heartRate: 140 },
      { second: 25, watts: 200, cadence: 91, heartRate: 148 },
      { second: 40, watts: 196, cadence: 90, heartRate: 150 },
    ],
    route: { id: 'circuit:bellwether', name: 'Bellwether Loop' },
    seed: 3_153,
    // #3198: four laps, so the first is not a flyer's (the last two are,
    // `tactics.ts` §`BOT_TACTIC_FLYER_LAPS`): this seed's field then has a bot
    // attack from Go, still away and in frame under the tactics caption.
    // `capture-lap-race-wiring.test.tsx` holds it.
    lapRace: { laps: 4, bots: 5, tier: 'brisk', itemsOn: true },
    cues: [
      { kind: 'item', second: 8 },
      { kind: 'item', second: 16 },
    ],
  },
  workout: {
    id: 'oyl-capture-scene:workout',
    keys: [
      { second: 0, watts: 0, cadence: 88, heartRate: 128 },
      { second: 20, watts: 0, cadence: 92, heartRate: 146 },
    ],
    workout: {
      query: 'workout=built-in:sweet-spot-3x12&length=45&intensity=5',
      fromSeconds: 590,
      thresholdWatts: 250,
    },
  },
  pacer: {
    id: 'oyl-capture-scene:pacer',
    keys: [
      { second: 0, watts: 200, cadence: 86, heartRate: 128 },
      { second: 10, watts: 245, cadence: 91, heartRate: 140 },
      { second: 25, watts: 225, cadence: 89, heartRate: 146 },
    ],
    pacer: { wattsPerKilogram: 3.1 },
    ghost: true,
  },
  'free-ride': {
    id: 'oyl-capture-scene:free-ride',
    keys: [
      { second: 0, watts: 190, cadence: 84, heartRate: 122 },
      { second: 10, watts: 230, cadence: 89, heartRate: 136 },
      { second: 40, watts: 215, cadence: 87, heartRate: 140 },
    ],
    route: { name: 'Open world' },
    openWorld: true,
    cues: [
      { kind: 'turn', second: 2, press: 'left' },
      { kind: 'turn', second: 2, press: 'right' },
    ],
  },
  park: {
    id: 'oyl-capture-scene:park',
    keys: [
      { second: 0, watts: 260, cadence: 88, heartRate: 132 },
      { second: 15, watts: 235, cadence: 90, heartRate: 142 },
      { second: 60, watts: 225, cadence: 89, heartRate: 146 },
    ],
    ...PARK_RIDE,
    startMetres: CAPTURE_PARK_START_METRES,
  },
  'pacer-gap': {
    id: 'oyl-capture-scene:pacer-gap',
    keys: [
      { second: 0, watts: 250, cadence: 86, heartRate: 126 },
      { second: 8, watts: 232, cadence: 90, heartRate: 138 },
      { second: 18, watts: 226, cadence: 90, heartRate: 143 },
      // Dropped: the legs go, and the pacer rides away.
      { second: 20, watts: 20, cadence: 62, heartRate: 146 },
      { second: 35, watts: 20, cadence: 64, heartRate: 134 },
      // And back, easing off onto its wheel.
      { second: 38, watts: 420, cadence: 101, heartRate: 146 },
      { second: 52, watts: 420, cadence: 100, heartRate: 166 },
      { second: 56, watts: 60, cadence: 84, heartRate: 165 },
      { second: 60, watts: 150, cadence: 88, heartRate: 160 },
    ],
    pacer: { wattsPerKilogram: 2.8 },
    setup: { label: 'Pacer intensity, watts per kilogram', key: 'ArrowUp', times: 4 },
    // From the start line: a pacer starts there, whoever starts further on.
    ...PARK_RIDE,
  },
  'group-ride': {
    id: 'oyl-capture-scene:group-ride',
    keys: [
      { second: 0, watts: 240, cadence: 87, heartRate: 128 },
      { second: 15, watts: 225, cadence: 90, heartRate: 138 },
      { second: 40, watts: 215, cadence: 89, heartRate: 142 },
      { second: 55, watts: 245, cadence: 92, heartRate: 147 },
    ],
    ...PARK_RIDE,
    startMetres: CAPTURE_GROUP_START_METRES,
    room: {
      // An odd seat is drawn to the right of a rider it is level with and an
      // even one to the left (`scene.ts` §`Rider.lane`), so the one who pulls
      // off is the only odd one: they go back past the others and not through them.
      riders: [
        // On the front, until they pull off, drop past the line and join its back.
        {
          seat: 1,
          keys: [
            { second: 0, metres: 27.5 },
            { second: 16, metres: 27.5 },
            { second: 26, metres: 7.5 },
            { second: 42, metres: 7.5 },
            { second: 54, metres: -7.5 },
          ],
        },
        // Who is then on the front.
        {
          seat: 2,
          keys: [
            { second: 0, metres: 25 },
            { second: 16, metres: 25 },
            { second: 26, metres: 5 },
          ],
        },
        // Whose wheel the rider comes up to, and keeps: never nearer the front than third.
        {
          seat: 4,
          keys: [
            { second: 0, metres: 22.5 },
            { second: 16, metres: 22.5 },
            { second: 26, metres: 2.5 },
          ],
        },
        // Two who join the room on the road, from behind.
        {
          seat: 6,
          keys: [
            { second: 20, metres: -26 },
            { second: 32, metres: -2.5 },
          ],
        },
        {
          seat: 8,
          keys: [
            { second: 24, metres: -28 },
            { second: 37, metres: -5 },
          ],
        },
      ],
    },
    setup: { label: 'Draft strength', key: 'ArrowLeft', times: 6 },
  },
};

/**
 * The Vite mode of the capture tool's build (`vite build --mode capture`,
 * `package.json` §`capture`), and of no other: a release build is
 * `production`, so in one {@link captureSceneFromHash} is always `undefined`
 * and `?capture=` is a parameter nothing reads.
 */
export const CAPTURE_MODE = 'capture';

/** The query of a `#/…?…` fragment, or `undefined` with none. */
function queryOf(hash: string): URLSearchParams | undefined {
  const query = /^[^?]*\?([^#]*)/.exec(hash)?.[1];
  return query === undefined ? undefined : new URLSearchParams(query);
}

/**
 * The scene the game's fragment asks for, or `undefined`: any name not in
 * {@link CAPTURE_SCENES} is none, and so is every name outside a build made in
 * {@link CAPTURE_MODE}.
 */
export function captureSceneFromHash(hash: string): CaptureScene | undefined {
  // ⚠️ Inline, and read nowhere else: the bundler writes the build's mode in
  // here, so outside a capture build this is `return undefined` and the
  // scenes are dropped from the bundle (`tools/capture/capture-stays-out.ts`).
  if (import.meta.env.MODE !== CAPTURE_MODE) return undefined;
  const name = queryOf(hash)?.get('capture');
  if (name === null || name === undefined || !Object.hasOwn(CAPTURE_SCENES, name)) {
    return undefined;
  }
  return CAPTURE_SCENES[name];
}

/**
 * The simulated rider a capture rides as: from the scene's start, in real time
 * (the capture tool's clock is what makes it a video's), at the script's
 * first power until the ride starts.
 */
export function captureRider(scene: CaptureScene): SimulatedRider {
  return {
    watts: scene.keys[0]?.watts ?? 0,
    speedup: 1,
    startMetres: scene.startMetres,
    capture: scene,
  };
}

/** What the script says at `second` of the ride, each reading a whole number. */
export function captureReadingAt(
  scene: CaptureScene,
  second: number,
): { readonly watts: number; readonly cadence: number; readonly heartRate: number } {
  const keys = scene.keys;
  const first = keys[0];
  if (first === undefined) return { watts: 0, cadence: 0, heartRate: 0 };
  let before = first;
  let after = first;
  for (const key of keys) {
    if (key.second <= second) before = key;
    if (key.second >= second) {
      after = key;
      break;
    }
    after = key;
  }
  const span = after.second - before.second;
  const share = span > 0 ? Math.min(1, Math.max(0, (second - before.second) / span)) : 0;
  const between = (from: number, to: number): number => Math.round(from + (to - from) * share);
  return {
    watts: between(before.watts, after.watts),
    cadence: between(before.cadence, after.cadence),
    heartRate: between(before.heartRate, after.heartRate),
  };
}

/**
 * The capture rider's sensors: the script, read on the ride's clock from the
 * instant the ride started ({@link start}). Before that, the script's first
 * second — the picker's reading, and the first frame's.
 */
export class CaptureSensors {
  readonly #scene: CaptureScene;
  readonly #held: ((second: number) => number | undefined) | undefined;
  #startedAtMs: number | undefined;

  /**
   * @param held #3153: on a workout scene, what the capture's trainer holds
   * at a second of the ride (`capture-workout.ts`): the power read then, in
   * place of the script's, as an ERG trainer makes it. `undefined` at a
   * second with no target is the script's.
   */
  constructor(scene: CaptureScene, held?: (second: number) => number | undefined) {
    this.#scene = scene;
    this.#held = held;
  }

  /** The ride started at `nowMs`: second nought of the script. */
  start(nowMs: number): void {
    this.#startedAtMs = nowMs;
  }

  /** What every sensor reads at `nowMs`: paired and live, all three. */
  read(nowMs: number): GameSensors {
    const second =
      this.#startedAtMs === undefined ? 0 : Math.max(0, (nowMs - this.#startedAtMs) / 1000);
    const reading = captureReadingAt(this.#scene, second);
    const held = this.#held?.(second);
    return {
      rider: { power: watts(Math.round(held ?? reading.watts)), live: true, paired: true },
      cadence: { value: reading.cadence, live: true, paired: true },
      heartRate: { value: reading.heartRate, live: true, paired: true },
    };
  }
}

/**
 * What a capture ride tells the capture tool after each frame, as
 * `window.__oylCapture`: how many frames drew the world, and where the ride
 * was on the last. Read by `tools/capture/render-capture.ts` and nothing in
 * the app.
 */
export interface CaptureSnapshot {
  /** Frames on which the world was drawn, from the ride's first. */
  readonly drawn: number;
  /** The rider's odometer, in metres. */
  readonly distance: number;
  /** The ride's elapsed seconds, on its own clock. */
  readonly elapsed: number;
  /**
   * #3175: the world this frame was drawn in, as the view says
   * (`port.ts` §`GameView.drawnWorld`): `realistic` once the realistic world
   * has arrived and the view draws it, `stylised` before then and on a ride
   * that fell back from it or left it. The capture tool shoots no frame until
   * this says `realistic`, and stops on any frame after that does not.
   */
  readonly world?: 'realistic' | 'stylised' | undefined;
  /**
   * #3153: what happened in the ride, at the frame it happened on
   * ({@link CaptureLog}): two captures of one scene are the same ride when
   * these are equal. Absent on a frame published before the log existed.
   */
  readonly events?: readonly CaptureEvent[] | undefined;
  /**
   * #4937: on a frame a film camera drew (`capture-film.ts`), why it may not
   * stand where it is, if it may not, and how many trees, bushes, walls and
   * posts it is inside. The capture tool stops on either. #4971: and how it
   * was taken, with the rider's speed in metres a second, which the tool prints.
   */
  readonly film?:
    | {
        readonly fault: string | undefined;
        readonly cut: number | undefined;
        readonly measures: FilmMeasures;
        readonly speed: number;
      }
    | undefined;
  /**
   * #4937: who the rider is drawn as, as the view was told when the ride
   * began. A film stops on any rider but its own
   * (`tools/capture/film-args.ts` §`FILM_RIDER`).
   */
  readonly rider?: CaptureDrawnRider | undefined;
}

/** A rider as Settings has them: which body, and which kit. @see CaptureSnapshot.rider */
export interface CaptureDrawnRider {
  readonly body: RiderBody | undefined;
  readonly kit: KitColour | undefined;
}

/**
 * One thing a capture ride did — #3153.
 *
 * - `round`: the Delivery round began, from `seed`, on these houses (each
 *   where it stands along the road, whole metres, in route order).
 * - `race`: the lap race began, from `seed`, with this field.
 * - `cue`: a scripted press ({@link CaptureCue}) was made; `taken` is whether
 *   the ride took it (a throw resolved to a side; an item use asked of a race).
 * - `score`: the round's score moved to this.
 * - `lap`: the rider crossed the course's line, ending this many laps.
 * - `block`: the workout moved to this block.
 */
export type CaptureHappening =
  | { readonly kind: 'round'; readonly seed: number; readonly houses: readonly number[] }
  | { readonly kind: 'race'; readonly seed: number; readonly field: readonly string[] }
  | {
      readonly kind: 'cue';
      readonly cue: CaptureCue['kind'];
      readonly second: number;
      readonly taken: boolean;
    }
  | { readonly kind: 'score'; readonly score: number }
  | { readonly kind: 'lap'; readonly lap: number }
  | { readonly kind: 'block'; readonly block: number };

/**
 * A {@link CaptureHappening} and the frame it happened on: how many frames had
 * drawn the world when it did, so `0` is before the first.
 */
export type CaptureEvent = CaptureHappening & { readonly frame: number };

/**
 * A capture ride's frames and {@link CaptureEvent}s — #3153: one per ride,
 * made at the press. The frames are counted here, so the frame an event is
 * stamped with is the one the capture tool counts.
 */
export class CaptureLog {
  readonly #events: CaptureEvent[] = [];
  #drawn = 0;

  /** Frames that have drawn the world, from the ride's first. */
  get drawn(): number {
    return this.#drawn;
  }

  /** A frame drew the world. */
  drew(): void {
    this.#drawn += 1;
  }

  /** Keep `happening`, at the frame the ride is on. */
  note(happening: CaptureHappening): void {
    this.#events.push({ ...happening, frame: this.#drawn });
  }

  /** A copy, so a published frame is not changed by the next. */
  events(): readonly CaptureEvent[] {
    return [...this.#events];
  }
}

/** The least time between two scripted presses, seconds: one press is one press, never a burst. */
export const CAPTURE_CUE_SPACING_SECONDS = 1;

/**
 * The scripted presses still to make, in order — #3153. {@link due} hands
 * back the next one once the ride is at its second, and at least
 * {@link CAPTURE_CUE_SPACING_SECONDS} after the last; the ride says when it
 * made it ({@link taken}), and a throw it could not make yet is asked again
 * on the next frame, until it can.
 */
export class CaptureCues {
  readonly #cues: readonly CaptureCue[];
  #next = 0;
  #lastAt = -Infinity;

  constructor(scene: CaptureScene) {
    this.#cues = scene.cues ?? [];
  }

  /** The next press, if the ride has reached its second. */
  due(second: number): CaptureCue | undefined {
    const cue = this.#cues[this.#next];
    return cue !== undefined &&
      second >= cue.second &&
      second >= this.#lastAt + CAPTURE_CUE_SPACING_SECONDS
      ? cue
      : undefined;
  }

  /** The press {@link due} handed back was made at `second` of the ride. */
  taken(second: number): void {
    this.#next += 1;
    this.#lastAt = second;
  }
}

/**
 * The storage a capture keeps Delivery's week, the levels finished and the
 * assist settings in — #3153: in memory, empty at the press, and gone with
 * the screen, so a capture reads none of this device's and writes none.
 */
export function captureStorage(): PreferenceStorage {
  const kept = new Map<string, string>();
  return {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => {
      kept.set(key, value);
    },
  };
}

/**
 * The rider's "own best" on a scene that races it — #3153: a bundled
 * synthetic ride, never a recorded one. A steady 8.6 m/s (31 km/h) for an
 * hour, so the HUD's gap reading moves with the script's power.
 */
export function captureGhostTrack(): GhostTrack {
  const elapsedSeconds: number[] = [];
  const distanceMetres: number[] = [];
  for (let second = 0; second <= 3_600; second += 1) {
    elapsedSeconds.push(second);
    distanceMetres.push(second * 8.6);
  }
  return buildGhostTrack({ elapsedSeconds, distanceMetres });
}

/** Where {@link publishCaptureFrame} writes: the window, unless a test hands in another. */
export interface CaptureTarget {
  __oylCapture?: CaptureSnapshot;
}

/** Publish a frame of a capture ride. */
export function publishCaptureFrame(
  snapshot: CaptureSnapshot,
  target: CaptureTarget = globalThis as CaptureTarget,
): void {
  target.__oylCapture = snapshot;
}
