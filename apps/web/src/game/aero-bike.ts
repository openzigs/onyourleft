// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The realistic world's road bike — #5037: which of its parts move, about
 * what, and by how much. Numbers only: `tools/realistic/blender/aero_bike/`
 * models it to these, `three-renderer.ts` §`withMovingBicycle` turns it in the
 * vertex shader by them, and {@link movedBikePoint} is the same arithmetic in
 * TypeScript, for the rider's shadow and for the tests.
 *
 * Every length is metres in `bicycle.ts`'s own frame: `+Z` forward, `+Y` up,
 * `+X` the rider's left, the origin on the road between the tyres.
 */
import {
  CRANK_AXIS_Y,
  CRANK_AXIS_Z,
  CRANK_LENGTH_METRES,
  STEERING_AXIS,
  type JointPoint,
  WHEEL_RADIUS,
  steeredPoint,
} from './bicycle';
import type { AeroBikeScheme } from './realistic-assets';

/**
 * What a vertex moves with, in the order the model's `_PART` numbers them
 * (`process_aero_bike.py` §PART).
 */
export const AERO_BIKE_PARTS = [
  'frame',
  'steer',
  'wheelR',
  'wheelF',
  'crank',
  'pedalR',
  'pedalL',
  'chain',
  'jockey0',
  'jockey1',
  'lamp',
  'spokesR',
  'spokesF',
] as const;

export type AeroBikePart = (typeof AERO_BIKE_PARTS)[number];

/** A part's number in the model's `_PART`. */
export function aeroBikePart(part: AeroBikePart): number {
  return AERO_BIKE_PARTS.indexOf(part);
}

/** How far ahead of the origin each hub is; both are at {@link WHEEL_RADIUS}'s height. */
export const AERO_REAR_HUB_Z = -0.5;
export const AERO_FRONT_HUB_Z = 0.52;

/**
 * How far each pedal's middle is from the bicycle's own. The realistic
 * rider's feet go to it, 1.2 cm further out than `bicycle.ts` puts the
 * stylised one's.
 */
export const AERO_PEDAL_ACROSS_METRES = 0.102;

/**
 * How far ahead of its steering axis the front hub is, square to the axis.
 * A real fork's rake is 43 to 50 mm; the stylised bicycle's axis runs through
 * the hub.
 */
export const AERO_FORK_RAKE_METRES = 0.045;

/**
 * What the fork, the front wheel and the bars turn about: the stylised
 * bicycle's head angle, 47 mm further back along the road.
 */
export const AERO_STEERING_AXIS: { readonly point: JointPoint; readonly direction: JointPoint } = {
  point: {
    x: 0,
    y: WHEEL_RADIUS - AERO_FORK_RAKE_METRES * STEERING_AXIS.direction.z,
    z: AERO_FRONT_HUB_Z + AERO_FORK_RAKE_METRES * STEERING_AXIS.direction.y,
  },
  direction: STEERING_AXIS.direction,
};

/**
 * What the model's cranks turn by to reach `bicycle.ts`' angle 0. The model is
 * built with its RIGHT crank pointing forward, so its left one points back;
 * `bicycle.ts` measures from the left one pointing up, a quarter turn on.
 */
export const AERO_CRANK_REST_RADIANS = Math.PI / 2;

/** Teeth on the ring the chain is on, and on the two small wheels it passes, upper then lower. */
export const AERO_RING_TEETH = 52;
export const AERO_JOCKEY_TEETH = [12, 14] as const;

/**
 * How far the chain has gone, as a share of the two links its picture repeats
 * by, for a crank angle: always in `(0, 1]`, so the picture only ever slides
 * one way from where a segment starts on it (`aero_bike/parts.py` §CHAIN_STRIP).
 *
 * @test-facing the shader says it again: `aero-bike.test.ts` holds this one to
 * the ring's teeth, `wheels-turn.test.ts` the shader's text to the same ones
 */
export function chainSlide(crankAngle: number): number {
  const pairs = (crankAngle * AERO_RING_TEETH) / (2 * Math.PI) / 2;
  return 1 - (pairs - Math.floor(pairs));
}

/** Where one bicycle's moving parts are. */
export interface AeroBikeMotion {
  /** How far its bars are turned, radians. @see RiderMarker.steer */
  readonly steer: number;
  /** How far its wheels have turned, radians, positive forward. */
  readonly wheel: number;
  /** Its crank angle, as `bicycle.ts` §`riderJoints` takes it. */
  readonly crank: number;
  /** How far each pedal is tipped toe-down, radians: the left (`+X`) one, then the right. */
  readonly pedals: readonly [number, number];
}

/** A turn about `+X`, `+Y` toward `+Z`: the way a wheel rolls and the cranks go. */
function turned(point: { x: number; y: number; z: number }, angle: number): void {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const { y, z } = point;
  point.y = y * c - z * s;
  point.z = y * s + z * c;
}

/**
 * Where a point of the model is drawn — `three-renderer.ts`
 * §`withMovingBicycle`'s vertex shader, said again. `jockeys` are the two
 * small chain wheels' middles as the model states them, `[y, z]`.
 *
 * ⚠️ Two statements of one motion: `aero-bike.test.ts` holds this one to the
 * joints the rider is posed by, and `wheels-turn.test.ts` holds the shader's
 * text to these constants.
 */
export function movedBikePoint(
  part: AeroBikePart,
  point: Readonly<JointPoint>,
  motion: Readonly<AeroBikeMotion>,
  jockeys: readonly (readonly [number, number])[] = [],
): JointPoint {
  const at = { x: point.x, y: point.y, z: point.z };
  const about = (y: number, z: number, angle: number): void => {
    at.y -= y;
    at.z -= z;
    turned(at, angle);
    at.y += y;
    at.z += z;
  };
  const crank = motion.crank + AERO_CRANK_REST_RADIANS;
  switch (part) {
    case 'wheelR':
    case 'spokesR':
      about(WHEEL_RADIUS, AERO_REAR_HUB_Z, motion.wheel);
      break;
    case 'wheelF':
    case 'spokesF':
      about(WHEEL_RADIUS, AERO_FRONT_HUB_Z, motion.wheel);
      break;
    case 'crank':
      about(CRANK_AXIS_Y, CRANK_AXIS_Z, crank);
      break;
    case 'pedalL':
    case 'pedalR': {
      // Carried round by the crank and kept at its own tilt, as a foot keeps it.
      const rest = part === 'pedalR' ? CRANK_LENGTH_METRES : -CRANK_LENGTH_METRES;
      about(CRANK_AXIS_Y, CRANK_AXIS_Z + rest, motion.pedals[part === 'pedalR' ? 1 : 0]);
      const axle = { x: 0, y: 0, z: rest };
      turned(axle, crank);
      at.y += axle.y;
      at.z += axle.z - rest;
      break;
    }
    case 'jockey0':
    case 'jockey1': {
      const index = part === 'jockey0' ? 0 : 1;
      const [y, z] = jockeys[index] ?? [0, 0];
      about(y, z, crank * jockeyRatio(index));
      break;
    }
    case 'frame':
    case 'steer':
    case 'chain':
    case 'lamp':
      break;
  }
  return part === 'steer' || part === 'wheelF' || part === 'spokesF'
    ? steeredPoint(at, motion.steer, at, AERO_STEERING_AXIS)
    : at;
}

/**
 * Turns of a small chain wheel for one of the cranks. The chain passes the
 * upper one on its outside, so that one turns backward.
 */
export function jockeyRatio(index: 0 | 1): number {
  return ((index === 0 ? -1 : 1) * AERO_RING_TEETH) / AERO_JOCKEY_TEETH[index];
}

/**
 * The turn a frame, in radians, at which the spokes begin to blur and at
 * which nothing but the blur is left.
 *
 * A wheel's closest spokes are 15° apart (24 to the rear wheel). A wheel that
 * turns by half of that between two frames is drawn the same turning either
 * way, and one that turns by about all of it is drawn standing: the flicker
 * of a wheel in a film. So the spokes are gone by half of it, which at 60
 * frames a second is 2.7 m/s.
 */
export const SPOKE_BLUR_FROM_RADIANS = 0.06;
export const SPOKE_BLUR_FULL_RADIANS = Math.PI / 24;
/** The most the blur changes in one frame, so that one long frame does not flash it. */
export const SPOKE_BLUR_STEP = 0.08;
/**
 * How many metres of each thing there are round a circle about the hub, which
 * is what a turning wheel spreads evenly along that circle
 * ({@link sweptCover}). The rear wheel has 24 spokes of 3.2 mm, 0.077 m. They
 * are drawn as 0.2 m of {@link SPOKE_HAZE_GREY}: many faint pixels, where as
 * few black ones as the blades have were a net of dots.
 * A disc has six arms of about 6 mm, and a rim one valve.
 */
export const SWEPT_METRES = { spokes: 0.2, arms: 0.036, valve: 0.006 } as const;
/** The linear grey of blurred spokes: about half as bright as the road on the side away from the sun. */
export const SPOKE_HAZE_GREY = 0.14;
/** The linear grey of a disc whose holes have blurred into it: a fifth of its ring is holes. */
export const DISC_BLURRED_GREY = 0.4;
/** A wheel's own rim is all further from its hub than this. Past the disc, only the valve is nearer. */
export const AERO_RIM_INSIDE_METRES = 0.259;
/** Each wheel's brake disc: how far to the rider's left it is, and how far out it goes. */
export const AERO_DISCS = {
  rear: { across: 0.0555, radius: 0.07 },
  front: { across: 0.0345, radius: 0.08 },
} as const;
/** How deep a disc's ring is, and how far from its middle its arms begin: past the hub's own. */
const DISC_RING_METRES = 0.014;
const DISC_ARMS_FROM_METRES = 0.022;
/** Half a disc's thickness, and the room its arms are told from the hub in. */
const DISC_HALF_METRES = 0.0012;

/**
 * Whether a place on a wheel is on its brake disc's ring, `1` or `0`.
 *
 * @test-facing the shader says it again ({@link SWEPT_COVER_GLSL}):
 * `aero-bike.test.ts` holds the two together, and this one to the model's file
 */
export function onDisc(front: boolean, across: number, radius: number): number {
  const disc = front ? AERO_DISCS.front : AERO_DISCS.rear;
  return Math.abs(across - disc.across) < DISC_HALF_METRES &&
    radius > disc.radius - DISC_RING_METRES - 0.0005
    ? 1
    : 0;
}

/**
 * The share of its pixels a place on a wheel is drawn in once the wheel is
 * fully blurred: the metres there are of it round its circle, over the circle.
 * So the spokes are a haze that thins from the hub to the rim, as a turning
 * wheel's are, and the valve and the disc's arms, which are on the held wheel,
 * do not stand still in it.
 *
 * The haze is in rings 5 mm wide, each up to 40 % thicker or thinner than the
 * mean, in no order: whatever turns is drawn out along its circle, and without
 * them the haze was an even gauze, which looked like a mesh and not like a
 * wheel turning. A square gives the order, so that every GPU has the same one.
 *
 * @test-facing as {@link onDisc}
 */
export function sweptCover(
  spokes: boolean,
  front: boolean,
  across: number,
  radius: number,
): number {
  const round = 2 * Math.PI * radius;
  if (spokes) {
    const ring = Math.floor(radius * 200) ** 2 * 0.618034;
    return Math.min(1, ((0.6 + 0.8 * (ring - Math.floor(ring))) * SWEPT_METRES.spokes) / round);
  }
  if (radius > 0.1 && radius < AERO_RIM_INSIDE_METRES) return SWEPT_METRES.valve / round;
  const disc = front ? AERO_DISCS.front : AERO_DISCS.rear;
  return Math.abs(across - disc.across) < DISC_HALF_METRES &&
    radius > DISC_ARMS_FROM_METRES &&
    onDisc(front, across, radius) === 0
    ? SWEPT_METRES.arms / round
    : 1;
}

/** {@link onDisc} and {@link sweptCover} in GLSL; `spokes` and `front` are 1 or 0. */
export const SWEPT_COVER_GLSL = `float oylOnDisc(float front, float across, float radius) {
  float disc = front > 0.5 ? ${String(AERO_DISCS.front.across)} : ${String(AERO_DISCS.rear.across)};
  float ring = front > 0.5 ? ${String(AERO_DISCS.front.radius)} : ${String(AERO_DISCS.rear.radius)};
  return abs(across - disc) < ${String(DISC_HALF_METRES)} && radius > ring - ${String(DISC_RING_METRES + 0.0005)} ? 1.0 : 0.0;
}
float oylSweptCover(float spokes, float front, float across, float radius) {
  float circle = 6.283185307179586 * radius;
  if (spokes > 0.5) return min(1.0, (0.6 + 0.8 * fract(floor(radius * 200.0) * floor(radius * 200.0) * 0.618034)) * ${String(SWEPT_METRES.spokes)} / circle);
  if (radius > 0.1 && radius < ${String(AERO_RIM_INSIDE_METRES)}) return ${String(SWEPT_METRES.valve)} / circle;
  float disc = front > 0.5 ? ${String(AERO_DISCS.front.across)} : ${String(AERO_DISCS.rear.across)};
  if (abs(across - disc) < ${String(DISC_HALF_METRES)} && radius > ${String(DISC_ARMS_FROM_METRES)} && oylOnDisc(front, across, radius) < 0.5) return ${String(SWEPT_METRES.arms)} / circle;
  return 1.0;
}`;

/** What {@link trackWheel} keeps between frames for one bicycle. */
export interface WheelTracker {
  /** The wheel angle last given, or `undefined` before the first. */
  last: number | undefined;
  /** How far the wheels have gone without being drawn to, radians. */
  held: number;
  /** How far its spokes are blurred, `0` to `1`. */
  blur: number;
}

export function emptyWheelTracker(): WheelTracker {
  return { last: undefined, held: 0, blur: 0 };
}

/**
 * How far to draw a bicycle's wheels turned this frame, given how far they
 * have turned. Slow wheels are drawn where they are, turning. As they speed up
 * the spokes open into an even haze ({@link WheelTracker.blur}), and once
 * nothing but the haze is left the wheel is held still, so nothing on it can
 * flicker. Slowing down, it turns on from where it was held.
 */
export function trackWheel(tracker: WheelTracker, angle: number): number {
  const turn = 2 * Math.PI;
  const step = tracker.last === undefined ? 0 : (((angle - tracker.last) % turn) + turn) % turn;
  tracker.last = angle;
  const wanted = Math.min(
    1,
    Math.max(
      0,
      (step - SPOKE_BLUR_FROM_RADIANS) / (SPOKE_BLUR_FULL_RADIANS - SPOKE_BLUR_FROM_RADIANS),
    ),
  );
  tracker.blur += Math.min(SPOKE_BLUR_STEP, Math.max(-SPOKE_BLUR_STEP, wanted - tracker.blur));
  // Short of 1 by a rounding, at exactly the speed the blur is full from.
  if (tracker.blur > 1 - 1e-9) tracker.held = (tracker.held + step) % turn;
  return angle - tracker.held;
}

/** What a scheme's paint is beyond its maps. Colours are linear, as `looks.py` paints them. */
export interface AeroBikePaint {
  /** The colour most of the frame is, which a tinted rider's own colour takes the place of. */
  readonly base: readonly [number, number, number];
  /** The colour of the panels, which a tinted rider keeps. */
  readonly panel: readonly [number, number, number];
  /** How much of a gloss coat lies over it: `1`, or `0` for the matt scheme. */
  readonly coat: 0 | 1;
}

const DEEP_GREEN = [0.0037, 0.0545, 0.0296] as const;
const BRIGHT_GREEN = [0.0091, 0.305, 0.107] as const;
const WHITE = [0.78, 0.78, 0.76] as const;

export const AERO_BIKE_PAINT: Readonly<Record<AeroBikeScheme, AeroBikePaint>> = {
  'green-white': { base: DEEP_GREEN, panel: WHITE, coat: 1 },
  'black-green': { base: [0.0167, 0.017, 0.0176], panel: BRIGHT_GREEN, coat: 0 },
  'white-green': { base: WHITE, panel: BRIGHT_GREEN, coat: 1 },
};

/**
 * How far a colour of a scheme's map is from its base toward its panels, `0` to
 * `1` — what decides which of the paint a tinted rider's colour replaces.
 */
export function panelShare(
  paint: AeroBikePaint,
  colour: readonly [number, number, number],
): number {
  let along = 0;
  let square = 0;
  for (const channel of [0, 1, 2] as const) {
    const across = paint.panel[channel] - paint.base[channel];
    along += (colour[channel] - paint.base[channel]) * across;
    square += across * across;
  }
  return Math.min(1, Math.max(0, along / square));
}
