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
 * What becomes of a piece of a wheel once the wheel turns too fast to see:
 * the model's `_SWEPT`, which its script writes by the piece
 * (`process_aero_bike.py` §SWEPT), so no level's flat sides have to be told
 * from a radius. `round` stays as it is. `gone` is spread along its circle:
 * the spokes, the valve and the brake disc's arms, all of which would stand
 * still in the blur of a held wheel, are drawn as {@link wheelHaze} instead.
 * `ring` is the brake disc, whose holes run into its steel.
 */
export const AERO_SWEPT = { round: 0, gone: 1, ring: 2 } as const;
/**
 * The one surface of a disc whose holes have blurred into it. A fifth of its
 * ring is holes, which are no metal: left to the maps they stayed as a ring of
 * dots, and the steel between them, all mirror, was as dark as what it faced.
 * So a blurred disc is a satin grey that the light falls on.
 */
export const DISC_BLURRED = { grey: 0.4, metalness: 0.6, roughness: 0.5 } as const;
/**
 * three's `<aomap_fragment>`, whose baked occlusion is not taken off a blurred
 * disc (`vOylSwept.y`): it left each hole a darker dot on the steel. Here and
 * not in `three-renderer.ts`, whose every capitalised light is one of its
 * lamps (`three-seam.test.ts`).
 */
export const DISC_OCCLUSION_GLSL = `vec3 oylOpenDiffuse = reflectedLight.indirectDiffuse;
  vec3 oylOpenSpecular = reflectedLight.indirectSpecular;
  #include <aomap_fragment>
  reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, oylOpenDiffuse, vOylSwept.y);
  reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, oylOpenSpecular, vOylSwept.y);`;

/** How far out a wheel's haze is drawn: a little into the rim, whose bore is 0.26 m, so that no gap shows. */
export const WHEEL_HAZE_RADIUS_METRES = 0.264;
/**
 * How many metres of dark spoke the haze spreads round a circle about the hub.
 * The rear wheel's 24 blades are 3.2 mm wide, 0.077 m. They are drawn as three
 * times that: at twice it a wheel at speed looked empty past its hub.
 */
export const WHEEL_HAZE_METRES = 0.24;
/** The most the haze hides, near the hub: more, and the steel disc behind it is a black ring. */
export const WHEEL_HAZE_MOST = 0.32;
/** How wide the haze's faint rings are, and how much thicker or thinner than the mean one is at most. */
const HAZE_RING_METRES = 0.012;
const HAZE_RING_DEPTH = 0.16;

/**
 * How much of what is behind a fast wheel its spokes hide, `radius` metres
 * from the hub: the metres there are of them round that circle, over the
 * circle. So it is a haze that thins from the hub to the rim, as a turning
 * wheel's is. It has faint rings, because whatever turns is drawn out along
 * its circle: with none the wheel looked like tinted glass.
 *
 * The shader says it again ({@link WHEEL_HAZE_GLSL}): `aero-bike.test.ts`
 * holds the two together. The wheels' shadow is made with it
 * (`rider-silhouette.ts` §`softenedSilhouette`).
 */
export function wheelHaze(radius: number): number {
  if (radius >= WHEEL_HAZE_RADIUS_METRES) return 0;
  const along = radius / HAZE_RING_METRES;
  const ring = 1 + HAZE_RING_DEPTH * Math.sin(2 * Math.PI * along) * Math.sin(3.7 * along);
  return (
    ring * Math.min(WHEEL_HAZE_MOST, WHEEL_HAZE_METRES / (2 * Math.PI * Math.max(radius, 1e-3)))
  );
}

/** {@link wheelHaze} in GLSL. */
export const WHEEL_HAZE_GLSL = `float oylWheelHaze(float radius) {
  if (radius >= ${String(WHEEL_HAZE_RADIUS_METRES)}) return 0.0;
  float along = radius / ${String(HAZE_RING_METRES)};
  float ring = 1.0 + ${String(HAZE_RING_DEPTH)} * sin(6.283185307179586 * along) * sin(3.7 * along);
  return ring * min(${String(WHEEL_HAZE_MOST)}, ${String(WHEEL_HAZE_METRES)} / (6.283185307179586 * max(radius, 0.001)));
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
 * the spokes give way to a haze ({@link WheelTracker.blur}), and once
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

/** A paint's linear colour as CSS writes one, for the choice's swatches in Settings — #5046. */
export function paintCss(colour: AeroBikePaint['base']): string {
  const bytes = colour.map((channel) =>
    Math.round(
      255 * (channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055),
    ),
  );
  return `rgb(${bytes.join(', ')})`;
}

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
