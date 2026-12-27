// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The rider is a bicycle, and it pedals at the cadence — #349.
 *
 * ## What is checkable here, and why it is nearly all of it
 *
 * `bicycle.ts` names no rendering library, so the whole of the rider's shape
 * and the whole of the pedalling are arithmetic: where every part is, which way
 * round it is, where the knee goes, and how far the cranks have turned after a
 * second of 92 rpm. All of that is asserted below, in jsdom's absence of a GPU.
 *
 * ⚠️ **What is NOT checkable here**, said plainly because this is #240's named
 * defect shape for this epic and it has caught this repository five times: that
 * any of it is **drawn**. A parts list `three-renderer.ts` never reads, or reads
 * once and never re-reads when the crank angle changes, satisfies every
 * assertion in this file. `three-renderer.test.ts` is what says the renderer
 * builds it and turns it; `game.browser.spec.ts` is what says the pixels move
 * when the cranks do, read back off a real drawing buffer; and
 * `GameView.test.tsx` is what says a real cadence reaches it at all.
 */

import { describe, expect, it } from 'vitest';

import {
  advanceCrank,
  ANKLE_SWING_RADIANS,
  BREATH_PITCH_RADIANS,
  BREATH_SECONDS,
  COASTING_HEEL_DROP_RADIANS,
  cadenceTurns,
  CRANK_PARKING_LEAN_RADIANS as PARKED_AT,
  emptyRiderMotion,
  pedallingShare,
  PELVIS_ROLL_RADIANS,
  riderMotion,
  TRUNK_ROCK_RADIANS,
  bicycleRoll,
  BICYCLE_COLOURS,
  combinedLean,
  CRANK_PARKING_LEAN_RADIANS,
  drawnCrankAngle,
  lowestPedalHeight,
  PEDAL_STRIKE_LEAN_RADIANS,
  UPPER_BODY_PIVOT,
  UPPER_BODY_UPRIGHT_SHARE,
  CRANK_AXIS_Y,
  CRANK_AXIS_Z,
  CRANK_LENGTH_METRES,
  emptyRiderJoints,
  handPosition,
  FOOT_BALL_SHARE,
  FOOT_TOE_DOWN_RADIANS,
  LEG_BONE_COUNT,
  legBones,
  LIMB_RADIUS_METRES,
  riderJoints,
  RIDER_HALF_WIDTH_METRES,
  RIDER_HEIGHT_METRES,
  RIDER_UPPER_BODY_PARTS,
  RIDER_UPPER_BODY_PARTS_BY_BODY,
  RIDER_UPPER_BODY_PARTS_FEMALE,
  MAXIMUM_CRANK_STEP_SECONDS,
  RIDER_BICYCLE_PARTS,
  RIDER_BODY_PARTS,
  RIDER_CRANK_PARTS,
  RIDER_PALETTE,
  RIDER_STAND_IN_BICYCLE_PARTS,
  RIDER_STAND_IN_PARTS_BY_BODY,
  STAND_IN_LEGS,
  STAND_IN_PALETTE,
  SIMULATED_DEVELOPMENT_METRES,
  simulatedCrankAngle,
  blendStance,
  emptyRiderStance,
  ELBOW_SWING_SHARE,
  HEAD_NOD_RADIANS,
  stanceOf,
  STANDING_BICYCLE_ROCK_RADIANS,
  turningCadence,
  STEERING_AXIS,
  steeredPoint,
  type DrawnPosture,
  type LimbBone,
  type RiderPart,
} from './bicycle';
import { NO_READING, hudReadings, type HudInput, type SensorReading } from './hud/fields';
import { DEFAULT_RIDING_POSITION, RIDING_POSITION_ORDER } from './rider';
import { atStartLine } from './simulation';
import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  routeProfile,
  type RoutePoint,
} from '@onyourleft/domain';

const TAU = Math.PI * 2;

/**
 * The largest distance any point of a part can be from its centre.
 *
 * A bounding sphere rather than a box, so it is correct whatever the part's
 * three rotations are — which is the point: a test that re-implemented the
 * rotation order would be checking this file's arithmetic against itself.
 */
function reachOf(solid: RiderPart['solid']): number {
  switch (solid.shape) {
    case 'box':
      return Math.hypot(solid.width, solid.height, solid.depth) / 2;
    case 'tube':
      return Math.hypot(solid.radius * 2, solid.length) / 2;
    case 'ring':
      return solid.radius + solid.thickness;
    // A part of a ring is inside the whole ring's sphere whatever it sweeps, so
    // this is the same bound and is loose rather than wrong — which is what a
    // bounding sphere is for. The bar's own extent is asserted exactly, from
    // its arc, in §"the rider sits on the bicycle".
    case 'bend':
      return solid.radius + solid.thickness;
    case 'ball':
      return solid.radius;
    case 'lathe':
      return Math.max(...solid.rings.map(([halfWidth, height]) => Math.hypot(halfWidth, height)));
    case 'ellipsoid':
      return Math.max(solid.width, solid.height, solid.depth) / 2;
  }
}

/**
 * Every number a solid's shape is built out of, so that each can be required to
 * be positive.
 *
 * ⚠️ **A `switch` rather than the ternary chain this replaced, and that is the
 * whole repair.** The chain read `box ? … : tube ? … : ring ? … : [radius]`, so
 * a shape it did not name fell through to the last arm and had only its
 * `radius` checked. #369's `bend` landed there: its `thickness` and its `sweep`
 * went unchecked, and a bar that swept **nothing** — a part that draws no
 * geometry at all — passed the test whose name is that every part can be built
 * from. A `switch` over the discriminant has no such arm, so a sixth
 * `RiderSolid` is a compile error here rather than a silent exemption.
 */
function sizesOf(solid: RiderPart['solid']): readonly number[] {
  switch (solid.shape) {
    case 'box':
      return [solid.width, solid.height, solid.depth];
    case 'tube':
      return [solid.radius, solid.length];
    case 'ring':
      return [solid.radius, solid.thickness];
    case 'bend':
      return [solid.radius, solid.thickness, solid.sweep];
    case 'ball':
      return [solid.radius];
    case 'lathe':
      return [solid.depthShare, solid.sides, ...solid.rings.map(([halfWidth]) => halfWidth)];
    case 'ellipsoid':
      return [solid.width, solid.height, solid.depth];
  }
}

/** The far end of a bone — the knee of a thigh, the ankle of a shin. */
function farEnd(bone: LimbBone): { readonly y: number; readonly z: number } {
  return {
    y: bone.y + (bone.length / 2) * Math.cos(bone.pitch),
    z: bone.z + (bone.length / 2) * Math.sin(bone.pitch),
  };
}

/** The near end of a bone — the hip of a thigh, the knee of a shin. */
function nearEnd(bone: LimbBone): { readonly y: number; readonly z: number } {
  return {
    y: bone.y - (bone.length / 2) * Math.cos(bone.pitch),
    z: bone.z - (bone.length / 2) * Math.sin(bone.pitch),
  };
}

/** Where the pedal on the `side` crank is, from the crank geometry alone. */
function pedalAt(crankAngle: number, side: 1 | -1): { readonly y: number; readonly z: number } {
  const angle = side === 1 ? crankAngle : crankAngle + Math.PI;
  return {
    y: CRANK_AXIS_Y + CRANK_LENGTH_METRES * Math.cos(angle),
    z: CRANK_AXIS_Z + CRANK_LENGTH_METRES * Math.sin(angle),
  };
}

/** Eight angles round one revolution, so nothing is asserted at one pose. */
const ROUND_THE_STROKE = [0, 1, 2, 3, 4, 5, 6, 7].map((step) => (step * TAU) / 8);

describe('the rider is a bicycle with somebody on it', () => {
  it('is built out of enough parts to read as one', () => {
    // A cheap guard against the whole list being emptied or filtered to nothing,
    // which would make every geometric assertion below pass over no parts at
    // all — the vacuous-pass shape `three-seam.test.ts` opens with.
    expect(RIDER_BODY_PARTS.length).toBeGreaterThan(12);
    expect(RIDER_CRANK_PARTS.length).toBeGreaterThan(4);
  });

  it('stands on the road rather than floating above it or sinking into it', () => {
    // The renderer places the rider at the marker's own `y`, unlike the bot and
    // the ghost which are lifted by a radius — so the model has to have its
    // wheels on zero itself.
    const lowest = Math.min(...RIDER_BODY_PARTS.map((each) => each.y - reachOf(each.solid)));
    expect(lowest).toBeGreaterThan(-0.005);
    expect(lowest).toBeLessThan(0.005);
  });

  it('is the size of a bicycle and a person, not of a lorry or a toy', () => {
    const highest = Math.max(...RIDER_BODY_PARTS.map((each) => each.y + reachOf(each.solid)));
    const furthestBack = Math.min(...RIDER_BODY_PARTS.map((each) => each.z - reachOf(each.solid)));
    const furthestForward = Math.max(
      ...RIDER_BODY_PARTS.map((each) => each.z + reachOf(each.solid)),
    );
    const widest = Math.max(
      ...RIDER_BODY_PARTS.map((each) => Math.abs(each.x) + reachOf(each.solid)),
    );

    // A cyclist on a road bike: about 1.5 m tall at the helmet, a wheelbase and
    // a bit under two metres long, and narrower than half the lane.
    expect(highest).toBeGreaterThan(1.3);
    expect(highest).toBeLessThan(1.8);
    expect(furthestForward - furthestBack).toBeGreaterThan(1.4);
    expect(furthestForward - furthestBack).toBeLessThan(2.1);
    expect(widest).toBeLessThan(0.6);
  });

  it('has two wheels of the same size, one at each end', () => {
    const wheels = RIDER_BODY_PARTS.filter((each) => each.solid.shape === 'ring');
    expect(wheels).toHaveLength(2);
    const [first, second] = wheels as [RiderPart, RiderPart];
    expect(reachOf(first.solid)).toBeCloseTo(reachOf(second.solid), 6);
    // Both on the bicycle's own plane, both on the ground, one behind the rider
    // and one in front of them.
    expect(first.x).toBe(0);
    expect(second.x).toBe(0);
    expect(first.y).toBeCloseTo(second.y, 6);
    expect(Math.min(first.z, second.z)).toBeLessThan(-0.3);
    expect(Math.max(first.z, second.z)).toBeGreaterThan(0.3);
  });

  it('turns both wheels so their axles run across the bicycle, not along it', () => {
    // ⚠️ The single most visible thing that can be wrong about a low-poly
    // bicycle: a torus left in its own plane is a hoop lying flat in the road.
    // A quarter turn about `+Y` is what stands it up, and nothing else here
    // would notice if it were dropped.
    for (const wheel of RIDER_BODY_PARTS.filter((each) => each.solid.shape === 'ring')) {
      expect(Math.abs(Math.cos(wheel.yaw))).toBeLessThan(1e-9);
      expect(wheel.pitch).toBe(0);
      expect(wheel.roll).toBe(0);
    }
  });

  it('draws every part in a colour the light budget knows about', () => {
    const palette = new Set<number>(BICYCLE_COLOURS);
    for (const each of [...RIDER_BODY_PARTS, ...RIDER_CRANK_PARTS]) {
      expect(palette.has(each.colour)).toBe(true);
    }
    // No duplicates, because `three-renderer.ts` folds this list into
    // `LIT_COLOURS` and that file's own test requires it to be a set.
    expect(new Set(BICYCLE_COLOURS).size).toBe(BICYCLE_COLOURS.length);
    expect(BICYCLE_COLOURS).toContain(RIDER_PALETTE.jersey);
  });

  it('wears the teal house kit, and legs darker than it — #623, #2037, #2123', () => {
    // The owner's ruling of 2026-11-05 (#2123): the house kit stays teal, its
    // own colour rather than the page's Hi-Vis accent. It was the sphere's
    // blue, 0x2f6fed, until #623.
    expect(RIDER_PALETTE.jersey).toBe(0x0b5c55);
    expect(RIDER_PALETTE.limb).toBe(0x07443f);
    // The legs stay darker than the jersey, so the pedalling reads as motion.
    const luminance = (hex: number): number =>
      0.2126 * ((hex >> 16) & 0xff) + 0.7152 * ((hex >> 8) & 0xff) + 0.0722 * (hex & 0xff);
    expect(luminance(RIDER_PALETTE.limb)).toBeLessThan(luminance(RIDER_PALETTE.jersey));
  });

  it('gives every part a solid something can actually be built from', () => {
    for (const each of [...RIDER_BODY_PARTS, ...RIDER_CRANK_PARTS]) {
      for (const size of sizesOf(each.solid)) {
        expect(size).toBeGreaterThan(0);
      }
      for (const number of [each.x, each.y, each.z, each.pitch, each.yaw, each.roll]) {
        expect(Number.isFinite(number)).toBe(true);
      }
    }
  });

  it('puts the crank parts around the axis rather than around the road', () => {
    // ⚠️ The crank list is in the bottom bracket's own frame, and a part of it
    // written in road coordinates would be a metre out — invisible in jsdom,
    // and a chainring hovering over the rider's shoulder on screen.
    for (const each of RIDER_CRANK_PARTS) {
      expect(Math.hypot(each.y, each.z)).toBeLessThan(CRANK_LENGTH_METRES * 1.5);
    }
  });

  it('hangs its two pedals half a turn apart, which is what a crankset is', () => {
    const pedals = RIDER_CRANK_PARTS.filter((each) => each.name.startsWith('pedal'));
    expect(pedals).toHaveLength(2);
    const [first, second] = pedals as [RiderPart, RiderPart];
    expect(first.y).toBeCloseTo(-second.y, 9);
    expect(first.x).toBeCloseTo(-second.x, 9);
    expect(Math.abs(first.y)).toBeCloseTo(CRANK_LENGTH_METRES, 9);
  });
});

/**
 * Where a point of a part's own centreline ends up, in the bicycle's frame.
 *
 * ⚠️ **This applies the three rotations X, then Y, then Z, then the
 * translation** — `RiderPart`'s own documented order, which `three-renderer.ts`
 * §`riderPartGeometry` builds with. It IS a re-implementation, and that is
 * deliberate here where `reachOf`'s bounding sphere deliberately avoids one:
 * the question below is not how big a part is but **where a particular point of
 * it lands**, and a hand on a bar cannot be checked any other way without a
 * GPU. The two disagreeing is the finding, not the noise.
 */
function placed(
  part: RiderPart,
  local: { readonly x: number; readonly y: number; readonly z: number },
): { readonly x: number; readonly y: number; readonly z: number } {
  const rx = (p: { x: number; y: number; z: number }, a: number) => ({
    x: p.x,
    y: p.y * Math.cos(a) - p.z * Math.sin(a),
    z: p.y * Math.sin(a) + p.z * Math.cos(a),
  });
  const ry = (p: { x: number; y: number; z: number }, a: number) => ({
    x: p.x * Math.cos(a) + p.z * Math.sin(a),
    y: p.y,
    z: -p.x * Math.sin(a) + p.z * Math.cos(a),
  });
  const rz = (p: { x: number; y: number; z: number }, a: number) => ({
    x: p.x * Math.cos(a) - p.y * Math.sin(a),
    y: p.x * Math.sin(a) + p.y * Math.cos(a),
    z: p.z,
  });
  const turned = rz(ry(rx({ ...local }, part.pitch), part.yaw), part.roll);
  return { x: turned.x + part.x, y: turned.y + part.y, z: turned.z + part.z };
}

/** Points along a part's centreline, in the bicycle's frame. */
function centreline(part: RiderPart): readonly { x: number; y: number; z: number }[] {
  const solid = part.solid;
  const steps = 24;
  if (solid.shape === 'bend') {
    return Array.from({ length: steps + 1 }, (_, step) => {
      const angle = solid.start + (step / steps) * solid.sweep;
      return placed(part, {
        x: solid.radius * Math.cos(angle),
        y: solid.radius * Math.sin(angle),
        z: 0,
      });
    });
  }
  if (solid.shape === 'tube') {
    return Array.from({ length: steps + 1 }, (_, step) =>
      placed(part, { x: 0, y: (step / steps - 0.5) * solid.length, z: 0 }),
    );
  }
  return [placed(part, { x: 0, y: 0, z: 0 })];
}

/** Every part of the handlebar — the tops, the two bends and the two drops. */
const BAR_PARTS = RIDER_BODY_PARTS.filter((each) => each.name.startsWith('bar '));

/** How far a point is from the nearest point of the bar's centreline. */
function distanceToBar(at: { readonly y: number; readonly z: number }, side: 1 | -1): number {
  let best = Number.POSITIVE_INFINITY;
  for (const part of BAR_PARTS) {
    // The tops run right across, so either hand can hold them; a bend and a
    // drop belong to one side of the bicycle.
    if (part.name !== 'bar tops' && Math.sign(part.x) !== side) continue;
    for (const point of centreline(part)) {
      if (part.name === 'bar tops' && Math.sign(point.x) !== side) continue;
      best = Math.min(best, Math.hypot(point.y - at.y, point.z - at.z));
    }
  }
  return best;
}

describe('the rider sits on the bicycle — #369', () => {
  it('has a drop bar rather than one straight tube across', () => {
    // The defect this replaces: the stylised bicycle's whole handlebar was a
    // single `tube`, which is a town bike, while `three-renderer.ts` drew a
    // curl on the realistic one from four literals of its own.
    const bends = BAR_PARTS.filter((each) => each.solid.shape === 'bend');
    expect(bends).toHaveLength(2);
    expect(BAR_PARTS.filter((each) => each.name.startsWith('bar drop'))).toHaveLength(2);
    // One bend each side, at the ends of the tops rather than in the middle.
    expect(bends.map((each) => Math.sign(each.x)).sort()).toEqual([-1, 1]);
    const tops = BAR_PARTS.find((each) => each.name === 'bar tops');
    expect(tops).toBeDefined();
    const half = reachOf((tops as RiderPart).solid);
    for (const bend of bends) {
      expect(Math.abs(bend.x)).toBeGreaterThan(half * 0.8);
    }
  });

  it('stands the bar on the head tube rather than near where it happens to be', () => {
    // ⚠️ **The link #369's first pass replaced with a coincidence of value.**
    // The bar was placed at `{ y: HEAD_TUBE_TOP_Y + 0.02, z: HEAD_TUBE_TOP_Z }`
    // and became the literals `0.98` and `0.34`, which are those two values
    // today — so nothing moved, no gate could see it, and the one statement of
    // where the bar is had quietly become two. The head tube moving is when it
    // would have been found, with the bar left floating where it was.
    const headTube = RIDER_BODY_PARTS.find((each) => each.name === 'head tube');
    expect(headTube).toBeDefined();
    const top = centreline(headTube as RiderPart).reduce((a, b) => (a.y > b.y ? a : b));
    const tops = BAR_PARTS.find((each) => each.name === 'bar tops');
    expect(tops).toBeDefined();
    // Directly above it and at the same point fore and aft: a stem, not a boom.
    expect((tops as RiderPart).z).toBeCloseTo(top.z, 9);
    const rise = (tops as RiderPart).y - top.y;
    expect(rise).toBeGreaterThan(0);
    expect(rise).toBeLessThan(0.05);
  });

  it('tapes the bar, which is what puts it in the renderer’s rubber', () => {
    // `three-renderer.ts` §`softly` sorts a part into the rubber merge or the
    // frame merge by this colour and by nothing else, so the bar being
    // tyre-coloured is a fact the drawing rests on rather than a taste. It was
    // sorted by a `'bar '` name prefix until #369's review, which is a second
    // statement of the same thing and drifts from this one in silence.
    for (const part of BAR_PARTS) {
      expect(part.colour, part.name).toBe(RIDER_PALETTE.tyre);
    }
    // …and a frame tube is not, or the whole bicycle would be bar tape.
    const headTube = RIDER_BODY_PARTS.find((each) => each.name === 'head tube');
    expect((headTube as RiderPart).colour).toBe(RIDER_PALETTE.frame);
  });

  it('curves the bar forward at the top and down to the drops, like a road bar', () => {
    // Read off the arc itself rather than from the constants that built it, so
    // a bend that was swept the wrong way — the arc through the BACK, which is
    // what a sweep with no start angle gives you — is a failure here.
    for (const bend of BAR_PARTS.filter((each) => each.solid.shape === 'bend')) {
      const arc = centreline(bend);
      const first = arc[0] as { y: number; z: number };
      const last = arc[arc.length - 1] as { y: number; z: number };
      const furthestForward = Math.max(...arc.map((point) => point.z));

      // It starts at the tops and ends at the drops: a whole bar's drop lower.
      expect(last.y).toBeLessThan(first.y - 0.1);
      expect(last.y).toBeGreaterThan(first.y - 0.16);
      // …and the curve's forward-most point is ahead of both ends, which is
      // what makes it a bar's reach rather than a hook pointing backwards.
      expect(furthestForward).toBeGreaterThan(first.z + 0.04);
      expect(furthestForward).toBeGreaterThan(last.z + 0.04);
      // The whole bend stays in the bicycle's own plane, at its own side.
      for (const point of arc) {
        expect(point.x).toBeCloseTo(bend.x, 9);
      }
    }
  });

  it('puts every hand position on the bar that is actually drawn', () => {
    // ⚠️ **The assertion #369 exists for.** Before it, the hands were a
    // `GRIP_Y`/`GRIP_Z` pair and the drops were four numbers in another file,
    // 50 mm apart, and every gate in this repository was green about it.
    for (const position of RIDING_POSITION_ORDER) {
      const at = handPosition(position);
      for (const side of [1, -1] as const) {
        // Within a bar's own radius plus the thickness of a hand: a hand that
        // is 50 mm off the tube is not holding it.
        expect(distanceToBar(at, side)).toBeLessThan(0.04);
      }
    }
  });

  it('draws the brake hood a hand on the hoods holds — PR #2116', () => {
    // The owner's ruling of 2026-11-04, "Fix again first": the hoods' hand
    // floated over the bar. The hood it holds was described and never drawn.
    const hoods = handPosition('hoods');
    for (const side of [1, -1] as const) {
      const hood = BAR_PARTS.find((part) => part.name === `bar hood ${side}`);
      expect(hood, `hood ${side}`).toBeDefined();
      const at = hood as RiderPart;
      expect(Math.sign(at.x)).toBe(side);
      // The hand rests on it: within a hood's own half-height and a hand's.
      expect(Math.hypot(at.y - hoods.y, at.z - hoods.z)).toBeLessThan(0.025);
      // PR #2116's third pass, review 5773686294: and it RISES forward, as a
      // lever body does off the bend — its nose up and ahead of its foot. A
      // turn about `+X` takes `+Z` toward `−Y`, so the nose's end is at
      // `(−sin, cos)` of the pitch times half the box's depth.
      const half = (at.solid as { readonly depth: number }).depth / 2;
      const pitch = at.pitch;
      const rise = -Math.sin(pitch) * half;
      const ahead = Math.cos(pitch) * half;
      expect(rise).toBeGreaterThan(0.01);
      expect(ahead).toBeGreaterThan(0.01);
      // 41°, from the bend's own geometry: between 30° and 50°.
      expect((Math.atan2(rise, ahead) * 180) / Math.PI).toBeGreaterThan(30);
      expect((Math.atan2(rise, ahead) * 180) / Math.PI).toBeLessThan(50);
    }
  });

  it('sets the bar below the saddle, as a road bicycle’s is — PR #2116', () => {
    // The owner's ruling of 2026-11-04, "Fix again first": the bar was level
    // with the saddle's top, at the realistic hips' height, and from the
    // three-quarter camera a hand on it read as a hand on the hip.
    const saddle = RIDER_BODY_PARTS.find((each) => each.name === 'saddle') as RiderPart;
    const top = saddle.y + (saddle.solid as { readonly height: number }).height / 2;
    const tops = BAR_PARTS.find((each) => each.name === 'bar tops') as RiderPart;
    expect(top - tops.y).toBeGreaterThan(0.06);
  });

  it('joins the top tube and the seat stays to the seat tube under the saddle, leaving a seat post — the modeller’s pass of 2026-11-18', () => {
    // Both met the seat tube AT the saddle: a top tube that climbed to it and
    // a rear triangle as tall as the rider's hips, the frame of a bicycle two
    // sizes too big. `from` is the end a tube is drawn from.
    const named = (name: string): RiderPart => {
      const found = RIDER_BODY_PARTS.find((each) => each.name === name);
      if (found === undefined) throw new Error(`no ${name}`);
      return found;
    };
    const ends = (tube: RiderPart): { from: [number, number]; to: [number, number] } => {
      const half = (tube.solid as { readonly length: number }).length / 2;
      const [dy, dz] = [half * Math.cos(tube.pitch), half * Math.sin(tube.pitch)];
      return { from: [tube.y - dy, tube.z - dz], to: [tube.y + dy, tube.z + dz] };
    };
    const saddle = named('saddle');
    const under = saddle.y - (saddle.solid as { readonly height: number }).height / 2;
    const seatTube = ends(named('seat tube'));
    const topTube = ends(named('top tube'));
    // A hand's breadth of post, at least, shows between the two.
    expect(under - topTube.from[0]).toBeGreaterThan(0.1);
    // The top tube is level or falls toward the saddle; it never climbs to it.
    expect(topTube.from[0]).toBeLessThanOrEqual(topTube.to[0]);
    // And it leaves the seat tube's own line — no gap, no tube in mid-air.
    const [by, bz] = seatTube.from;
    const [sy, sz] = seatTube.to;
    const offLine = (y: number, z: number): number =>
      Math.abs((sz - bz) * (y - by) - (sy - by) * (z - bz)) / Math.hypot(sy - by, sz - bz);
    expect(offLine(...topTube.from)).toBeLessThan(1e-9);
    expect(topTube.from[0]).toBeGreaterThan(by);
    // The seat stays leave the same cluster, either side, down to the rear hub.
    for (const side of [-1, 1]) {
      const stay = ends(named(`seat stay ${String(side)}`));
      expect(offLine(...stay.from)).toBeLessThan(0.02);
      expect(Math.abs(stay.from[0] - topTube.from[0])).toBeLessThan(0.03);
      expect(stay.to[0]).toBeLessThan(stay.from[0]);
    }
  });

  it('draws the seat post as a thinner, dark tube from the seat cluster to the saddle — #2849', () => {
    const named = (name: string): RiderPart => {
      const found = RIDER_BICYCLE_PARTS.find((each) => each.name === name);
      if (found === undefined) throw new Error(`no ${name}`);
      return found;
    };
    const ends = (tube: RiderPart): { from: [number, number]; to: [number, number] } => {
      const half = (tube.solid as { readonly length: number }).length / 2;
      const [dy, dz] = [half * Math.cos(tube.pitch), half * Math.sin(tube.pitch)];
      return { from: [tube.y - dy, tube.z - dz], to: [tube.y + dy, tube.z + dz] };
    };
    const post = named('seat post');
    const seatTube = named('seat tube');
    const topTube = ends(named('top tube'));
    const saddle = named('saddle');
    const postEnds = ends(post);
    const tubeEnds = ends(seatTube);
    // The seat tube stops at the cluster, where the top tube leaves it, and
    // the post carries on from there: no gap, and no frame tube hiding it.
    for (const at of [0, 1]) {
      expect(tubeEnds.to[at]).toBeCloseTo(topTube.from[at] as number, 9);
      expect(postEnds.from[at]).toBeCloseTo(topTube.from[at] as number, 9);
    }
    // On the seat tube's own line, up to the saddle's underside.
    expect(post.pitch).toBeCloseTo(seatTube.pitch, 9);
    const under = saddle.y - (saddle.solid as { readonly height: number }).height / 2;
    expect(under - postEnds.to[0]).toBeGreaterThanOrEqual(0);
    expect(under - postEnds.to[0]).toBeLessThan(0.01);
    expect(postEnds.to[0] - postEnds.from[0]).toBeGreaterThan(0.1);
    // Thinner than the frame, dark, and six sides: 24 triangles in every world.
    const radius = (part: RiderPart): number => (part.solid as { readonly radius: number }).radius;
    expect(radius(post)).toBeLessThan(radius(seatTube) * 0.7);
    expect(radius(post)).toBeGreaterThan(0.01);
    expect(post.colour).toBe(RIDER_PALETTE.tyre);
    expect(post.solid).toMatchObject({ shape: 'tube', sides: 6 });
    // And it is the bicycle's, so it does not turn with the bars.
    expect(post.steers).toBeUndefined();
  });

  it('gets lower with every position the drag table charges less air for', () => {
    // `rider.ts` orders the three most-air-pushed first and charges 0.42, 0.36
    // and 0.31 m² for them. A bar whose drops were ABOVE its tops would make
    // that table describe a bicycle nobody is drawing.
    const heights = RIDING_POSITION_ORDER.map((position) => handPosition(position).y);
    for (let at = 1; at < heights.length; at += 1) {
      expect(heights[at] as number).toBeLessThan(heights[at - 1] as number);
    }
    // And the two the rider reaches for are a real bar's drop apart.
    expect(handPosition('upright').y - handPosition('drops').y).toBeGreaterThan(0.1);
    expect(handPosition('upright').y - handPosition('drops').y).toBeLessThan(0.17);
  });

  it('draws the rider in the position `rider.ts` rides them in by default', () => {
    // The merged geometry is built once, so the drawn hands are one position's.
    // That it is the DEFAULT is what keeps the picture and the drag area from
    // describing two different riders on the same frame.
    const grips = emptyRiderJoints();
    riderJoints(0, grips, 0);
    const hoods = handPosition(DEFAULT_RIDING_POSITION);
    for (const grip of grips.grip) {
      expect(grip.y).toBeCloseTo(hoods.y, 9);
      expect(grip.z).toBeCloseTo(hoods.z, 9);
    }
  });

  it('reaches the bar with an arm, rather than with a tow rope or a stub', () => {
    // The arms are drawn as tubes from the shoulder to the grip, so they take
    // whatever length the gap between the two happens to be: move the bar and
    // the arm simply grows, with nothing complaining. This is what complains.
    //
    // ⚠️ **The bound is tight on purpose, and it was measured rather than
    // guessed.** A first version allowed 0.40–0.62 m and a bar moved 150 mm
    // forward passed it — 0.599 m, which on a rider 1.515 m tall at the helmet
    // is an arm two fifths of their height. Shoulder-to-hand is about 0.30 of a
    // person's stature, and a rider measuring 1.515 m crouched stands about
    // 1.75 m, so the arm is ~0.52 m at the very most.
    const arms = RIDER_BODY_PARTS.filter((each) => each.name.startsWith('arm '));
    expect(arms).toHaveLength(2);
    for (const arm of arms) {
      const length = (arm.solid as { readonly length: number }).length;
      expect(length).toBeGreaterThan(0.42);
      expect(length).toBeLessThan(0.53);
      // …and the arm runs DOWN and FORWARD from the shoulder at a road fit's
      // angle. A bar far enough forward flattens it towards a reach; a bar too
      // close stands it up under the rider.
      const ends = centreline(arm);
      const lowest = ends.reduce((a, b) => (a.y < b.y ? a : b));
      const highest = ends.reduce((a, b) => (a.y > b.y ? a : b));
      const belowHorizontal =
        (Math.atan2(highest.y - lowest.y, lowest.z - highest.z) * 180) / Math.PI;
      expect(belowHorizontal).toBeGreaterThan(35);
      expect(belowHorizontal).toBeLessThan(55);
      // …and it ends ON the bar rather than short of it or through it.
      expect(distanceToBar(lowest, Math.sign(arm.x) as 1 | -1)).toBeLessThan(0.05);
    }
  });

  it('sets the saddle a leg above the bottom bracket, not a stool above it', () => {
    // Saddle height is the one measurement every rider knows, and it is what
    // makes a bicycle look ridden rather than sat on. About 109 % of the inside
    // leg is the usual fit; here the leg is the thigh and shin this file
    // already builds, so the check is against those rather than a new number.
    const saddle = RIDER_BODY_PARTS.find((each) => each.name === 'saddle');
    expect(saddle).toBeDefined();
    const height = (saddle as RiderPart).y - CRANK_AXIS_Y;
    const leg = legBones(0);
    const oneLeg = (leg[0] as LimbBone).length + (leg[1] as LimbBone).length;
    // The saddle sits between the extended leg's reach less a crank and that
    // reach itself: a rider whose knee never straightens, and one who cannot
    // reach the bottom of the stroke, are the two failures either side.
    expect(height).toBeGreaterThan(oneLeg - CRANK_LENGTH_METRES * 1.3);
    expect(height).toBeLessThan(oneLeg);
  });
});

describe('the legs follow the cranks', () => {
  it('is two legs of three bones each — a thigh, a shin and, since #2849, a foot', () => {
    expect(LEG_BONE_COUNT).toBe(6);
    // Both thighs and shins first, in the order every reader indexes them
    // by, and the feet after them.
    expect(legBones(0).map((bone) => bone.name)).toEqual([
      'thigh 1',
      'shin 1',
      'thigh -1',
      'shin -1',
      'foot 1',
      'foot -1',
    ]);
  });

  it('puts the ball of every foot on its own pedal, toe-down, at every angle of the stroke — #2849', () => {
    // ⚠️ **The assertion the whole animation rests on.** The pedal position is
    // recomputed here from the crank geometry rather than read out of the
    // result, so a leg solved against the wrong angle, the wrong side or a
    // crank of the wrong length is a red test rather than a rider whose feet
    // orbit somewhere near their bicycle. Since #2849 it is the BALL of the
    // foot, on its sole, that is on the pedal — the modeller's pass of
    // 2026-11-18's rule for the realistic rider.
    for (const angle of ROUND_THE_STROKE) {
      const bones = legBones(angle);
      for (const [index, side] of ([1, -1] as const).entries()) {
        const foot = bones[4 + index] as LimbBone;
        const heel = nearEnd(foot);
        const toe = farEnd(foot);
        const along = { y: (toe.y - heel.y) / foot.length, z: (toe.z - heel.z) / foot.length };
        // The perpendicular above the foot's middle: its sole is a radius under it.
        const up = { y: along.z, z: -along.y };
        expect(up.y).toBeGreaterThan(0);
        const ball = {
          y: heel.y + FOOT_BALL_SHARE * foot.length * along.y - LIMB_RADIUS_METRES * up.y,
          z: heel.z + FOOT_BALL_SHARE * foot.length * along.z - LIMB_RADIUS_METRES * up.z,
        };
        const pedal = pedalAt(angle, side);
        expect(ball.y).toBeCloseTo(pedal.y, 9);
        expect(ball.z).toBeCloseTo(pedal.z, 9);
        // Toe-down by the realistic foot's 12°, in the bicycle's frame, at
        // every angle: the toe ahead of the heel and lower.
        expect(Math.atan2(heel.y - toe.y, toe.z - heel.z)).toBeCloseTo(FOOT_TOE_DOWN_RADIANS, 9);
        expect(FOOT_TOE_DOWN_RADIANS).toBeCloseTo((12 * Math.PI) / 180, 12);
        // A shoe's length, on the leg's own side of the bicycle.
        expect(foot.length).toBeGreaterThan(0.22);
        expect(foot.length).toBeLessThan(0.3);
        expect(foot.x).toBeCloseTo((bones[index * 2] as LimbBone).x, 12);
      }
    }
  });

  it('ends each shin at its foot’s ankle, over the heel, above and behind the pedal — #2849', () => {
    for (const angle of ROUND_THE_STROKE) {
      const bones = legBones(angle);
      for (const [index, side] of ([1, -1] as const).entries()) {
        const ankle = farEnd(bones[index * 2 + 1] as LimbBone);
        const foot = bones[4 + index] as LimbBone;
        const heel = nearEnd(foot);
        const toe = farEnd(foot);
        // On the foot's own middle line, so the shin meets the foot rather than air…
        const offLine =
          Math.abs((toe.z - heel.z) * (ankle.y - heel.y) - (toe.y - heel.y) * (ankle.z - heel.z)) /
          foot.length;
        expect(offLine).toBeLessThan(1e-9);
        // …nearer the heel than the toe…
        const along =
          ((ankle.y - heel.y) * (toe.y - heel.y) + (ankle.z - heel.z) * (toe.z - heel.z)) /
          (foot.length * foot.length);
        expect(along).toBeGreaterThan(0.1);
        expect(along).toBeLessThan(0.4);
        // …and above and behind the pedal, as an ankle is.
        const pedal = pedalAt(angle, side);
        expect(ankle.y - pedal.y).toBeGreaterThan(0.05);
        expect(pedal.z - ankle.z).toBeGreaterThan(0.05);
      }
    }
  });

  it('joins the thigh to the shin at one knee rather than at two', () => {
    for (const angle of ROUND_THE_STROKE) {
      const bones = legBones(angle);
      for (const index of [0, 1]) {
        const thigh = bones[index * 2] as LimbBone;
        const shin = bones[index * 2 + 1] as LimbBone;
        const knee = farEnd(thigh);
        const other = nearEnd(shin);
        expect(knee.y).toBeCloseTo(other.y, 9);
        expect(knee.z).toBeCloseTo(other.z, 9);
        // Both bones of a leg are on the same side of the bicycle.
        expect(thigh.x).toBeCloseTo(shin.x, 9);
      }
    }
  });

  it('bends the knee forward, never backward', () => {
    // ⚠️ The cosine rule gives an angle and not a side, so the mirror solution
    // is exactly as valid arithmetically and is a leg bending the wrong way —
    // the most obviously broken thing this function could draw, and the one a
    // jsdom test can still see.
    for (const angle of ROUND_THE_STROKE) {
      const bones = legBones(angle);
      for (const index of [0, 1]) {
        const thigh = bones[index * 2] as LimbBone;
        const hip = nearEnd(thigh);
        const ankle = farEnd(bones[index * 2 + 1] as LimbBone);
        const knee = farEnd(thigh);
        // Twice the signed area of the triangle hip → ankle → knee, read in the
        // side plane with `y` first. ⚠️ **The sign convention is worth deriving
        // rather than remembering**: the ankle is below the hip, so
        // `ankle.y − hip.y` is negative; a knee ahead of the line therefore has
        // `knee.z − hip.z` positive against it, and the product — and so the
        // cross — is **negative**. A knee bending backwards flips it.
        const cross = (ankle.y - hip.y) * (knee.z - hip.z) - (ankle.z - hip.z) * (knee.y - hip.y);
        expect(ankle.y).toBeLessThan(hip.y);
        expect(cross).toBeLessThan(-0.02);
        // The same claim said a second way, and without a cross product: a knee
        // that bent backwards would be behind the hip rather than ahead of it.
        expect(knee.z).toBeGreaterThan(hip.z);
      }
    }
  });

  it('draws every bone its own length all round the stroke: no leg stretched to its ankle', () => {
    // ⚠️ **Exact since #2849.** Until then the leg was fitted 3 mm short of
    // the furthest point of the stroke and the clamp stretched the shin over
    // it, which this test allowed 1 % for. The ankle is nearer the hip than
    // the pedal was, so nothing is stretched. What this rules out besides is
    // the naive alternative: a knee put at the midpoint, which makes both
    // bones as long as the reach and varies them by 60 % across a revolution.
    const first = legBones(0);
    for (let step = 0; step <= 720; step += 1) {
      legBones((step * TAU) / 720).forEach((bone, index) => {
        expect(bone.length, bone.name).toBeCloseTo((first[index] as LimbBone).length, 9);
      });
    }
    for (const bone of first.slice(0, 4)) {
      expect(bone.length).toBeGreaterThan(0.4);
      expect(bone.length).toBeLessThan(0.5);
    }
  });

  it('bends the knee at the bottom of every stroke, in every position — #2849', () => {
    // The leg reaches its ankle, never further than the thigh and the shin
    // together less 5 cm, so the clamp in `kneeBetween` is not reached by
    // anything drawn and the knee is never straight — a rider's is not at the
    // bottom of a stroke, and the modeller's pass found the realistic one
    // straight only because its foot was 9 cm too low.
    const [thigh, shin] = legBones(0) as [LimbBone, LimbBone];
    const postures: readonly DrawnPosture[] = [...RIDING_POSITION_ORDER, 'standing', 'aero'];
    let furthest = 0;
    for (const posture of postures) {
      const stance = stanceOf(posture, emptyRiderStance());
      for (let step = 0; step < 720; step += 1) {
        const joints = riderJoints((step * TAU) / 720, emptyRiderJoints(), 0, stance);
        for (const index of [0, 1] as const) {
          const ankle = joints.ankle[index];
          furthest = Math.max(
            furthest,
            Math.hypot(ankle.y - joints.hips.y, ankle.z - joints.hips.z),
          );
        }
      }
    }
    expect(furthest).toBeLessThan(thigh.length + shin.length - 0.05);
    // And not folded up either: the seated leg still reaches most of the way.
    expect(furthest).toBeGreaterThan(0.75);
  });

  it('keeps the ankle well clear of the hip, at every angle', () => {
    // ⚠️ **The invariant `kneeBetween` divides by, checked rather than
    // guarded.** If the hip and the ankle ever met there would be no direction
    // to resolve the knee against and the whole rider would leave the screen as
    // a `NaN`. They are both fixed numbers from the pedal, so this is a
    // property of the geometry — and moving the saddle onto the bottom bracket
    // turns it red, which a branch nothing can reach would not.
    for (let step = 0; step <= 720; step += 1) {
      for (const index of [0, 1]) {
        const bones = legBones((step * TAU) / 720);
        const hip = nearEnd(bones[index * 2] as LimbBone);
        const ankle = farEnd(bones[index * 2 + 1] as LimbBone);
        expect(Math.hypot(ankle.y - hip.y, ankle.z - hip.z)).toBeGreaterThan(0.4);
      }
    }
  });

  it('never produces a number a matrix cannot hold', () => {
    // A `NaN` from `Math.acos` out of range does not take one leg off the
    // screen: it propagates through the instance matrix and takes the whole
    // mesh with it. Swept finely, because the reach is nearest its limit over
    // a narrow arc at the bottom of the stroke.
    for (let step = 0; step <= 720; step += 1) {
      for (const bone of legBones((step * TAU) / 720)) {
        for (const number of [bone.x, bone.y, bone.z, bone.length, bone.pitch]) {
          expect(Number.isFinite(number)).toBe(true);
        }
      }
    }
  });

  it('moves the legs when the cranks move', () => {
    // The whole claim in one line: a different crank angle is a different pose.
    const top = legBones(0);
    const quarter = legBones(Math.PI / 2);
    expect(quarter.map((bone) => bone.pitch)).not.toEqual(top.map((bone) => bone.pitch));
  });

  it('is unchanged by a whole revolution, so the stroke is a cycle', () => {
    const pose = (angle: number) => legBones(angle).map((bone) => bone.pitch.toFixed(9));
    expect(pose(TAU + 0.3)).toEqual(pose(0.3));
  });
});

/**
 * A reading, as it arrives from `game/sensors.ts`.
 *
 * The four shapes that file produces: nothing paired at all, paired and live,
 * paired and quiet, and the reading of a channel whose value is missing.
 */
const READINGS: ReadonlyArray<{ readonly what: string; readonly reading: SensorReading }> = [
  { what: 'a live cadence sensor', reading: { value: 92, live: true, paired: true } },
  { what: 'no cadence sensor at all', reading: { value: undefined, live: false, paired: false } },
  {
    what: 'a sensor that has gone quiet',
    reading: { value: undefined, live: false, paired: true },
  },
  {
    what: 'a trainer that has not notified yet',
    reading: { value: undefined, live: false, paired: true },
  },
  {
    what: 'a live reading with no number in it',
    reading: { value: undefined, live: true, paired: true },
  },
  {
    what: 'a live reading that is not a number',
    reading: { value: Number.NaN, live: true, paired: true },
  },
  { what: 'a rider freewheeling', reading: { value: 0, live: true, paired: true } },
  // ⚠️ **The case that makes `live` load-bearing rather than redundant.**
  // `game/sensors.ts` clears the value of a channel that has gone quiet, so
  // every other reading here would behave identically if `advanceCrank` read
  // only the number — and the cranks would then go on turning at the last rate
  // a dropped sensor reported, which is the exact claim #349 forbids. A
  // producer that kept the last number is one change away.
  { what: 'a stale number from a dropped link', reading: { value: 88, live: false, paired: true } },
];

function route(): ReturnType<typeof routeProfile> {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 100; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(index * 0.4),
    });
  }
  return routeProfile(points);
}

function hudCadence(reading: SensorReading): string {
  const profile = route();
  const input: HudInput = {
    profile,
    state: atStartLine(profile),
    cadence: reading,
    heartRate: { value: undefined, live: false, paired: false },
  };
  const found = hudReadings(input).find((each) => each.key === 'cadence');
  expect(found).toBeDefined();
  return (found as { readonly value: string }).value;
}

describe('the cranks turn at the cadence, and only at the cadence', () => {
  it('advances by exactly the revolutions the reading claims', () => {
    // 92 rpm for a fifth of a second is 92/60 × 0.2 revolutions. The angle *is*
    // the integral of the number on the HUD, which is the whole of #349's
    // second criterion.
    const after = advanceCrank(0, { value: 92, live: true }, 0.2);
    expect(after).toBeCloseTo(((92 * TAU) / 60) * 0.2, 9);
  });

  it('turns twice as far in twice the time, and twice as fast at twice the rate', () => {
    // ⚠️ Both steps stay under {@link MAXIMUM_CRANK_STEP_SECONDS}, or the
    // doubling would be measuring the stall bound rather than the rate.
    const slow = advanceCrank(0, { value: 45, live: true }, 0.1);
    const fast = advanceCrank(0, { value: 90, live: true }, 0.1);
    const longer = advanceCrank(0, { value: 45, live: true }, 0.2);
    expect(fast).toBeCloseTo(slow * 2, 9);
    expect(longer).toBeCloseTo(slow * 2, 9);
  });

  it('accumulates across frames rather than restarting from where it began', () => {
    let angle = 0;
    for (let frame = 0; frame < 60; frame += 1) {
      angle = advanceCrank(angle, { value: 60, live: true }, 1 / 60);
    }
    // 60 rpm for one second is exactly one revolution, which wraps to zero.
    expect(Math.min(angle, TAU - angle)).toBeLessThan(1e-9);
  });

  it('keeps the angle small however long the ride runs', () => {
    let angle = 0;
    for (let frame = 0; frame < 5000; frame += 1) {
      angle = advanceCrank(angle, { value: 95, live: true }, 1 / 60);
    }
    expect(angle).toBeGreaterThanOrEqual(0);
    expect(angle).toBeLessThan(TAU);
  });

  it('leaves the cranks exactly where they were when there is no cadence', () => {
    for (const { what, reading } of READINGS) {
      const moved = advanceCrank(1.234, reading, 0.2) !== 1.234;
      // The `what` rides along in the comparison so that a failure names the
      // reading that broke rather than reporting `true !== false`.
      expect({ what, moved }).toEqual({ what, moved: reading.live && (reading.value ?? 0) > 0 });
    }
  });

  it('turns exactly when the HUD shows a cadence number', () => {
    // ⚠️ **The agreement, asserted against `hud/fields.ts` itself rather than
    // against a restatement of its rule.** #349's own words are that *"a rider
    // pedalling at a fixed rate while the HUD reads 92 rpm is worse than a
    // sphere, because it claims something false"* — so the two have to be the
    // same condition, and a change to either side that broke the agreement
    // would be caught here rather than on a phone.
    for (const { what, reading } of READINGS) {
      const shown = hudCadence(reading) !== NO_READING;
      const turning = advanceCrank(1.234, reading, 0.2) !== 1.234;
      // ⚠️ A rider freewheeling is the one case where the HUD shows a number
      // and the cranks do not turn — because the number is zero, and zero
      // revolutions a minute *is* still cranks.
      expect({ what, turning }).toEqual({
        what,
        turning: shown && (reading.value ?? 0) > 0,
      });
    }
  });

  it('does not spin through a backgrounded minute on the frame it comes back', () => {
    // `simulation.ts` bounds its own catch-up for the same reason; this is that
    // rule for the one thing on screen that integrates a rate.
    const afterAStall = advanceCrank(0, { value: 90, live: true }, 300);
    const afterTheBound = advanceCrank(0, { value: 90, live: true }, MAXIMUM_CRANK_STEP_SECONDS);
    expect(afterAStall).toBeCloseTo(afterTheBound, 9);
  });

  it('survives a clock that went backwards, and an angle that arrived broken', () => {
    expect(advanceCrank(1.5, { value: 90, live: true }, -1)).toBeCloseTo(1.5, 9);
    expect(advanceCrank(1.5, { value: 90, live: true }, Number.NaN)).toBeCloseTo(1.5, 9);
    expect(advanceCrank(Number.NaN, { value: 90, live: true }, 0.1)).toBe(0);
    expect(advanceCrank(-1, { value: undefined, live: false }, 0.1)).toBeCloseTo(TAU - 1, 9);
  });
});

/**
 * The bot's and the ghost's cranks, which come from neither a sensor nor a
 * clock — #368.
 *
 * ⚠️ **#368's second criterion is a decision to record rather than a behaviour
 * to implement**: *"neither has a cadence, so `advanceCrank`'s honesty rule
 * does not apply as written. Decide and record: either derive a cadence from
 * their speed and a fixed gear… or leave them still. Do not invent a rate and
 * call it a reading."*
 *
 * The decision is a **third** option, and the assertions below are what make it
 * checkable: the angle is a pure function of the odometer at a fixed
 * development, so nothing is integrated, nothing is a rate, and there is no
 * state to be wrong across a pause.
 */
describe("a simulated rider's cranks turn because its wheels did — #368", () => {
  it('turns exactly one revolution per development of road', () => {
    expect(simulatedCrankAngle(0)).toBe(0);
    expect(simulatedCrankAngle(SIMULATED_DEVELOPMENT_METRES)).toBeCloseTo(0, 9);
    expect(simulatedCrankAngle(SIMULATED_DEVELOPMENT_METRES / 2)).toBeCloseTo(Math.PI, 9);
    expect(simulatedCrankAngle(SIMULATED_DEVELOPMENT_METRES / 4)).toBeCloseTo(Math.PI / 2, 9);
  });

  it('stands still for a rider who is standing still', () => {
    // ⚠️ **The honesty property, and it falls out rather than being enforced.**
    // `advanceCrank` needs an explicit rule to stop a rider with no cadence
    // pedalling; a bot that has not moved has not turned its cranks because
    // there is nothing in the derivation but the distance.
    expect(simulatedCrankAngle(137.5)).toBe(simulatedCrankAngle(137.5));
    expect(simulatedCrankAngle(0)).toBe(0);
  });

  it('carries no state, so a five-minute stall changes nothing', () => {
    // ⚠️ **What `MAXIMUM_CRANK_STEP_SECONDS` exists to bound for the rider does
    // not arise here at all.** A backgrounded phone hands the next frame a gap
    // of minutes; an integrator would spin through hundreds of revolutions on
    // that frame, and this returns the angle for wherever the bot now is.
    const before = simulatedCrankAngle(400);
    const away = simulatedCrankAngle(9_999);

    expect(simulatedCrankAngle(400)).toBe(before);
    expect(away).toBe(simulatedCrankAngle(9_999));
  });

  it('wraps into one turn however long the ride', () => {
    for (const distance of [0, 1, 6.2, 1_000, 250_000, -12]) {
      const angle = simulatedCrankAngle(distance);

      expect(angle).toBeGreaterThanOrEqual(0);
      expect(angle).toBeLessThan(Math.PI * 2);
    }
  });

  it('answers a distance that is not a distance with a defined angle', () => {
    // A `NaN` reaching a rotation matrix is a rider that is not drawn at all.
    expect(simulatedCrankAngle(Number.NaN)).toBe(0);
    expect(simulatedCrankAngle(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('produces a plausible cadence across the speeds this game reaches', () => {
    // ⚠️ **The one thing the gear is chosen for**, and it is stated as the
    // range rather than as the ratio: a development that made 30 km/h read as
    // 40 rpm or as 160 would be visibly wrong in a way no other assertion here
    // could see. 20, 30 and 40 km/h come out at about 54, 81 and 108 rpm.
    for (const [kilometresPerHour, low, high] of [
      [20, 45, 65],
      [30, 70, 95],
      [40, 95, 125],
    ] as const) {
      const metresPerSecond = kilometresPerHour / 3.6;
      const revolutionsPerMinute = (metresPerSecond * 60) / SIMULATED_DEVELOPMENT_METRES;

      expect(revolutionsPerMinute).toBeGreaterThan(low);
      expect(revolutionsPerMinute).toBeLessThan(high);
    }
  });

  it('is not `advanceCrank` with a made-up reading', () => {
    // ⚠️ **The claim #368 asks to be recorded, made mechanical.** If a
    // simulated rider's angle went through `advanceCrank`, it would need a
    // `SensorReading` this program had invented — and it would then depend on a
    // frame's elapsed time, which is the thing that makes a stall wrong. Two
    // riders at the same distance agree whatever happened between the frames.
    expect(simulatedCrankAngle(613.4)).toBe(simulatedCrankAngle(613.4));
    // And a rider whose cranks are advanced by `advanceCrank` with no reading
    // does not move at all, which is the rule that does NOT apply here.
    expect(advanceCrank(1.2, { live: false, value: 90 }, 1)).toBeCloseTo(1.2, 9);
    expect(simulatedCrankAngle(SIMULATED_DEVELOPMENT_METRES / 2)).not.toBeCloseTo(0, 3);
  });
});

describe('the joints a realistic body is posed onto — #369', () => {
  /** A bone's two ends, from its midpoint, length and pitch. */
  function ends(bone: LimbBone): readonly [readonly [number, number], readonly [number, number]] {
    const dy = (bone.length / 2) * Math.cos(bone.pitch);
    const dz = (bone.length / 2) * Math.sin(bone.pitch);
    return [
      [bone.y - dy, bone.z - dz],
      [bone.y + dy, bone.z + dz],
    ];
  }

  it('puts each knee and ankle exactly where the stylised leg puts it, at every angle', () => {
    // ⚠️ The claim #369 needs: ONE source for where a leg is. A realistic knee
    // solved a second way would drift from the stylised one, and the HUD's
    // cadence would be drawn by two different legs.
    const joints = emptyRiderJoints();
    for (let step = 0; step < 72; step += 1) {
      const angle = (step / 72) * TAU;
      riderJoints(angle, joints, 0);
      const bones = legBones(angle);
      for (const index of [0, 1] as const) {
        const thigh = bones[index * 2] as LimbBone;
        const shin = bones[index * 2 + 1] as LimbBone;
        const [, knee] = ends(thigh);
        const [, ankle] = ends(shin);
        expect(joints.knee[index].x).toBeCloseTo(thigh.x, 12);
        expect(joints.knee[index].y).toBeCloseTo(knee[0], 9);
        expect(joints.knee[index].z).toBeCloseTo(knee[1], 9);
        // #2849: the shin ends at the ankle, and the foot joint is the pedal
        // under the stylised foot's ball.
        expect(joints.ankle[index].x).toBeCloseTo(shin.x, 12);
        expect(joints.ankle[index].y).toBeCloseTo(ankle[0], 9);
        expect(joints.ankle[index].z).toBeCloseTo(ankle[1], 9);
        const pedal = pedalAt(angle, index === 0 ? 1 : -1);
        expect(joints.foot[index].y).toBeCloseTo(pedal.y, 12);
        expect(joints.foot[index].z).toBeCloseTo(pedal.z, 12);
      }
    }
  });

  it('puts each foot on its own pedal, half a turn apart', () => {
    const joints = riderJoints(0.3, emptyRiderJoints(), 0);
    for (const index of [0, 1] as const) {
      const foot = joints.foot[index];
      expect(Math.hypot(foot.y - CRANK_AXIS_Y, foot.z - CRANK_AXIS_Z)).toBeCloseTo(
        CRANK_LENGTH_METRES,
        12,
      );
    }
    const [left, right] = joints.foot;
    expect(left.y - CRANK_AXIS_Y).toBeCloseTo(-(right.y - CRANK_AXIS_Y), 12);
    expect(left.x).toBe(-right.x);
  });

  it('moves the legs only when the crank angle does — #349’s rule, for the realistic rider', () => {
    const a = riderJoints(1.1, emptyRiderJoints(), 0);
    const same = riderJoints(1.1, emptyRiderJoints(), 0);
    const turned = riderJoints(1.1 + Math.PI / 2, emptyRiderJoints(), 0);
    expect(same).toEqual(a);
    expect(turned.foot[0]).not.toEqual(a.foot[0]);
    // The body does not move with the cranks: hips, shoulders and hands hold.
    expect(turned.hips).toEqual(a.hips);
    expect(turned.shoulders).toEqual(a.shoulders);
    expect(turned.grip).toEqual(a.grip);
  });

  it('writes into the set it is given rather than making another', () => {
    const joints = emptyRiderJoints();
    expect(riderJoints(0, joints, 0)).toBe(joints);
  });
});

const DEGREE = Math.PI / 180;

describe('the body stays more upright than the bicycle — #546', () => {
  const LEANS = [-38, -25, -10, -2, 2, 10, 25, 38].map((degrees) => degrees * DEGREE);

  it('puts the pair’s centre of mass exactly at the lean the physics asks for', () => {
    for (const lean of LEANS) {
      const roll = bicycleRoll(lean);
      expect(combinedLean(roll.bicycle, roll.body)).toBeCloseTo(lean, 12);
    }
  });

  it('leans the bicycle further than that and the body less far, by a quarter', () => {
    for (const lean of LEANS) {
      const roll = bicycleRoll(lean);
      // The bicycle leans MORE than the combined lean…
      expect(Math.abs(roll.bicycle)).toBeGreaterThan(Math.abs(lean));
      expect(Math.sign(roll.bicycle)).toBe(Math.sign(lean));
      // …the body is held back toward upright, against it…
      expect(roll.body).toBeCloseTo(-UPPER_BODY_UPRIGHT_SHARE * roll.bicycle, 12);
      // …so the body, in the world, leans LESS than the combined lean.
      expect(Math.abs(roll.bicycle + roll.body)).toBeLessThan(Math.abs(lean));
    }
    // By how much, at a lean a rider reaches: a few per cent, not a multiplier.
    const at30 = bicycleRoll(30 * DEGREE);
    expect(at30.bicycle / DEGREE).toBeGreaterThan(30.5);
    expect(at30.bicycle / DEGREE).toBeLessThan(32);
  });

  it('is upright when nobody leans, with no negative zero to carry', () => {
    expect(bicycleRoll(0)).toEqual({ bicycle: 0, body: 0 });
    expect(Object.is(bicycleRoll(0).body, -0)).toBe(false);
  });

  it('balances as a centre of mass should: a rigid rider leans as one body, and a split one between its two parts', () => {
    for (const lean of LEANS) {
      expect(combinedLean(lean, 0)).toBeCloseTo(lean, 12);
      const body = -0.3 * lean;
      const combined = combinedLean(lean, body);
      expect(Math.min(lean, lean + body)).toBeLessThan(combined);
      expect(Math.max(lean, lean + body)).toBeGreaterThan(combined);
    }
  });

  it('rolls only the shoulders about the hips; the hands, the hips and the feet are the bicycle’s', () => {
    const upright = riderJoints(0.7, emptyRiderJoints(), 0);
    const held = riderJoints(0.7, emptyRiderJoints(), 0.2);
    expect(held.hips).toEqual(upright.hips);
    expect(held.hips.y).toBe(UPPER_BODY_PIVOT.y);
    expect(held.hips.z).toBe(UPPER_BODY_PIVOT.z);
    expect(held.grip).toEqual(upright.grip);
    expect(held.foot).toEqual(upright.foot);
    // The back keeps its length and turns by the roll, toward −X for a
    // positive one, which is the renderer's sign.
    const back = (joints: typeof upright): readonly [number, number] => [
      joints.shoulders.x - joints.hips.x,
      joints.shoulders.y - joints.hips.y,
    ];
    const [ux, uy] = back(upright);
    const [hx, hy] = back(held);
    expect(Math.hypot(hx, hy)).toBeCloseTo(Math.hypot(ux, uy), 12);
    expect(Math.atan2(-hx, hy)).toBeCloseTo(0.2, 12);
    expect(held.shoulders.z).toBe(upright.shoulders.z);
  });
});

describe('the inside pedal never touches the road — #546', () => {
  const EVERY_CRANK_ANGLE = Array.from({ length: 3_600 }, (_, step) => (step / 3_600) * TAU);

  it('states where a pedal strikes as about 31.4°, from this file’s own pedal and crank', () => {
    expect(PEDAL_STRIKE_LEAN_RADIANS / DEGREE).toBeCloseTo(31.4, 1);
    // …and the closed form is the geometry's: just under it no crank angle
    // touches, just over it one does, either way.
    for (const side of [1, -1]) {
      const under = Math.min(
        ...EVERY_CRANK_ANGLE.map((angle) =>
          lowestPedalHeight(side * (PEDAL_STRIKE_LEAN_RADIANS - 0.001), angle),
        ),
      );
      const over = Math.min(
        ...EVERY_CRANK_ANGLE.map((angle) =>
          lowestPedalHeight(side * (PEDAL_STRIKE_LEAN_RADIANS + 0.001), angle),
        ),
      );
      expect(under).toBeGreaterThan(0);
      expect(over).toBeLessThan(0);
    }
  });

  it('parks the cranks with the OUTSIDE pedal down past the parking lean', () => {
    // A positive lean tips the bicycle toward −X, so the +X arm is outside and
    // at six o'clock at π; a negative lean, the −X arm, at 0.
    for (const angle of [0, 1, 2, 3, 4, 5, 6]) {
      expect(drawnCrankAngle(angle, CRANK_PARKING_LEAN_RADIANS)).toBe(Math.PI);
      expect(drawnCrankAngle(angle, -CRANK_PARKING_LEAN_RADIANS)).toBe(0);
      expect(drawnCrankAngle(angle, 40 * DEGREE)).toBe(Math.PI);
    }
    // And the pedal on the high side is the outside one there: at six o'clock
    // on the side the bicycle leans away from.
    expect(lowestPedalHeight(40 * DEGREE, Math.PI)).toBeGreaterThan(0.05);
  });

  it('leaves the cranks alone until the lean comes near the strike', () => {
    for (const angle of [0, 0.5, 2, 4]) {
      expect(drawnCrankAngle(angle, 0)).toBe(angle);
      expect(drawnCrankAngle(angle, 15 * DEGREE)).toBe(angle);
      expect(drawnCrankAngle(angle, -15 * DEGREE)).toBe(angle);
    }
    // "Where the renderer left them" stays that until something has to move.
    expect(drawnCrankAngle(undefined, 15 * DEGREE)).toBeUndefined();
    expect(drawnCrankAngle(undefined, 30 * DEGREE)).toBe(Math.PI);
  });

  it('eases a crank nobody gave an angle in from rest, rather than snapping it — #586', () => {
    // Inside the band there is no angle to swing from, and it used to jump
    // straight to parked. It swings from top dead centre, the renderers' own
    // pose for a crankset never given one.
    const middle = CRANK_PARKING_LEAN_RADIANS - 4 * DEGREE;
    const eased = drawnCrankAngle(undefined, middle) as number;
    expect(eased).toBeCloseTo(drawnCrankAngle(0, middle) as number, 12);
    // Part of the way round: neither at rest nor parked.
    const apart = (a: number, b: number): number =>
      Math.abs(((a - b + 3 * Math.PI) % TAU) - Math.PI);
    expect(apart(eased, 0)).toBeGreaterThan(0.1);
    expect(apart(eased, Math.PI)).toBeGreaterThan(0.1);
    let previous = 0;
    for (let hundredths = 1; hundredths <= 4_500; hundredths += 1) {
      const here = drawnCrankAngle(undefined, (hundredths / 100) * DEGREE) ?? 0;
      expect(apart(here, previous)).toBeLessThan(0.02);
      previous = here;
    }
  });

  // ⚠️ **8 s, a ceiling rather than a budget — #682.** Vitest's default 5 s was nobody's choice for
  // this case: under coverage on CI it took 1.0 s to 2.4 s over thirteen green `main` runs on
  // 2026-09-28 (36370135206 to 36405580515), the slowest on 36383955618 (the slower of the two
  // runners, a job over 1 000 s) — 49 % of that default. 8 s is about three times the slowest, so a
  // slow-down is red. It is not a hang guard: this case is synchronous and Vitest cannot interrupt
  // one, so a genuine hang is caught only by the job’s own stop (docs/agents/ci.md §4c).
  it('keeps every pedal off the road at every crank angle and every lean to 45°, either way', () => {
    for (let degrees = -45; degrees <= 45; degrees += 0.25) {
      const lean = degrees * DEGREE;
      for (let step = 0; step < 360; step += 1) {
        const drawn = drawnCrankAngle((step / 360) * TAU, lean) as number;
        expect(lowestPedalHeight(lean, drawn)).toBeGreaterThanOrEqual(0);
      }
    }
  }, 8_000);

  it('swings the cranks to parked rather than snapping them', () => {
    for (const angle of [0, 1.5, 3, 4.5]) {
      let previous = drawnCrankAngle(angle, 0) as number;
      for (let hundredths = 1; hundredths <= 4_500; hundredths += 1) {
        const here = drawnCrankAngle(angle, (hundredths / 100) * DEGREE) as number;
        const moved = Math.abs(((here - previous + 3 * Math.PI) % TAU) - Math.PI);
        expect(moved).toBeLessThan(0.02);
        previous = here;
      }
    }
  });
});

describe('a rider who moves like a rider — #625', () => {
  const HALF_PI = Math.PI / 2;

  it('rocks the pelvis and the trunk toward the downstroke, by the cited amplitudes, and ankles each foot', () => {
    // `+X`'s pedal is at the crank angle, so at a quarter turn it is half-way
    // down its downstroke: the roll toward `+X` is a NEGATIVE roll.
    const down = riderMotion(HALF_PI, 1, 0, emptyRiderMotion());
    expect(down.pelvisRoll).toBeCloseTo(-PELVIS_ROLL_RADIANS, 12);
    expect(down.trunkRoll).toBeCloseTo(-TRUNK_ROCK_RADIANS, 12);
    // The `+X` heel drops through its downstroke; the other toe points.
    expect(down.ankle[0]).toBeCloseTo(ANKLE_SWING_RADIANS, 12);
    expect(down.ankle[1]).toBeCloseTo(-ANKLE_SWING_RADIANS, 12);
    // Half a stroke on, everything the other way.
    const up = riderMotion(3 * HALF_PI, 1, 0, emptyRiderMotion());
    expect(up.pelvisRoll).toBeCloseTo(PELVIS_ROLL_RADIANS, 12);
    expect(up.trunkRoll).toBeCloseTo(TRUNK_ROCK_RADIANS, 12);
    expect(up.ankle[0]).toBeCloseTo(-ANKLE_SWING_RADIANS, 12);
    expect(up.ankle[1]).toBeCloseTo(ANKLE_SWING_RADIANS, 12);
    // The sources' figures, as radians: 2°, 6° (the upper end of 3.4–7.2°,
    // since #1999's ruling that 3° did not read from behind), and half of a
    // 24° ankle range.
    expect((PELVIS_ROLL_RADIANS * 180) / Math.PI).toBeCloseTo(2, 9);
    expect((TRUNK_ROCK_RADIANS * 180) / Math.PI).toBeCloseTo(6, 9);
    expect((ANKLE_SWING_RADIANS * 180) / Math.PI).toBeCloseTo(12, 9);
  });

  it('draws no rock, no pelvis roll and no ankling with no cadence — and still breathes', () => {
    const quarter = BREATH_SECONDS / 4;
    for (const crank of [0, 0.7, HALF_PI, 2, Math.PI, 4.5]) {
      const still = riderMotion(crank, 0, quarter, emptyRiderMotion());
      expect(Math.abs(still.pelvisRoll)).toBe(0);
      expect(Math.abs(still.trunkRoll)).toBe(0);
      // #4644: the heels a little down at every crank angle alike: a pose, no motion.
      expect(still.ankle[0]).toBeCloseTo(COASTING_HEEL_DROP_RADIANS, 12);
      expect(still.ankle[1]).toBeCloseTo(COASTING_HEEL_DROP_RADIANS, 12);
      expect(still.ankle[0]).toBeGreaterThan(0.05);
      // A coasting rider breathes: a quarter of a breath is the peak.
      expect(still.trunkPitch).toBeCloseTo(BREATH_PITCH_RADIANS, 12);
    }
  });

  it('scales the stroke by how much of it is drawn, and refuses a share outside nought to one', () => {
    const half = riderMotion(HALF_PI, 0.5, 0, emptyRiderMotion());
    expect(half.trunkRoll).toBeCloseTo(-TRUNK_ROCK_RADIANS / 2, 12);
    expect(riderMotion(HALF_PI, 7, 0, emptyRiderMotion()).trunkRoll).toBeCloseTo(
      -TRUNK_ROCK_RADIANS,
      12,
    );
    expect(Math.abs(riderMotion(HALF_PI, Number.NaN, 0, emptyRiderMotion()).trunkRoll)).toBe(0);
    expect(Math.abs(riderMotion(HALF_PI, -1, 0, emptyRiderMotion()).trunkRoll)).toBe(0);
    // A crank angle that is not a number rocks nothing, rather than writing a
    // NaN into every bone of the body.
    const lost = riderMotion(Number.NaN, 1, 0, emptyRiderMotion());
    expect(Math.abs(lost.trunkRoll) + Math.abs(lost.pelvisRoll) + Math.abs(lost.ankle[0])).toBe(0);
  });

  it('breathes from the ride clock alone: one breath a period, and the same moment gives the same breath', () => {
    const at = (seconds: number): number =>
      riderMotion(1, 1, seconds, emptyRiderMotion()).trunkPitch;
    expect(at(0)).toBeCloseTo(0, 12);
    expect(at(BREATH_SECONDS / 4)).toBeCloseTo(BREATH_PITCH_RADIANS, 12);
    expect(at((3 * BREATH_SECONDS) / 4)).toBeCloseTo(-BREATH_PITCH_RADIANS, 12);
    expect(at(123.4)).toBeCloseTo(at(123.4 + BREATH_SECONDS), 12);
    // A clock that is not a number breathes nothing rather than a NaN.
    expect(riderMotion(1, 1, Number.NaN, emptyRiderMotion()).trunkPitch).toBe(0);
  });

  it('writes into the motion it is handed and returns it — nothing is made a frame', () => {
    const into = emptyRiderMotion();
    const ankle = into.ankle;
    expect(riderMotion(1, 1, 3, into)).toBe(into);
    expect(into.ankle).toBe(ankle);
  });

  it('fades the stroke out as a bend parks the cranks, over drawnCrankAngle’s own band', () => {
    expect(pedallingShare(0)).toBe(1);
    expect(pedallingShare(0.2)).toBe(1);
    expect(pedallingShare(PARKED_AT)).toBe(0);
    expect(pedallingShare(-PARKED_AT - 0.1)).toBe(0);
    // Inside the band, strictly between and falling: where the crank is
    // swinging to parked, the rock is fading, and it never jumps.
    const band = (8 * Math.PI) / 180;
    let previous = 1;
    for (let step = 1; step < 20; step += 1) {
      const share = pedallingShare(PARKED_AT - band + (band * step) / 20);
      expect(share).toBeLessThan(previous);
      expect(share).toBeGreaterThan(0);
      expect(previous - share).toBeLessThan(0.12);
      previous = share;
    }
    // Where drawnCrankAngle leaves the crank alone, the stroke is whole.
    expect(drawnCrankAngle(1, PARKED_AT - band - 0.01)).toBe(1);
    expect(pedallingShare(PARKED_AT - band - 0.01)).toBe(1);
  });

  it('turns the cranks and rocks the body on exactly the same readings — the HUD’s', () => {
    const cases: readonly [SensorReading, boolean][] = [
      [{ live: true, value: 90, paired: true }, true],
      [{ live: false, value: 90, paired: true }, false],
      [{ live: true, value: undefined, paired: true }, false],
      [{ live: true, value: Number.NaN, paired: true }, false],
    ];
    for (const [reading, turns] of cases) {
      expect(cadenceTurns(reading), JSON.stringify(reading)).toBe(turns);
      // …and the cranks move on exactly those.
      expect(advanceCrank(1, reading, 0.1) !== 1, JSON.stringify(reading)).toBe(turns);
    }
  });
});

describe('the rider in each position on the bicycle — #1999', () => {
  const POSTURES: readonly DrawnPosture[] = ['upright', 'hoods', 'drops', 'aero', 'standing'];
  const apart = (
    a: { readonly x: number; readonly y: number; readonly z: number },
    b: { readonly x: number; readonly y: number; readonly z: number },
  ): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

  it('puts the hands on the bar where each position holds it: the tops, the hoods, the drops', () => {
    const where: Record<DrawnPosture, ReturnType<typeof handPosition>> = {
      upright: handPosition('upright'),
      hoods: handPosition('hoods'),
      drops: handPosition('drops'),
      // The aero tuck is in the drops, and a standing rider on the hoods.
      aero: handPosition('drops'),
      standing: handPosition('hoods'),
    };
    for (const posture of POSTURES) {
      const joints = riderJoints(0.4, emptyRiderJoints(), 0, stanceOf(posture, emptyRiderStance()));
      for (const grip of joints.grip) {
        expect(grip.y, posture).toBeCloseTo(where[posture].y, 12);
        expect(grip.z, posture).toBeCloseTo(where[posture].z, 12);
      }
      // The owner's ruling of 2026-11-04: across the bar too. The hoods and
      // the drops are on the bends, the bar's own ends; the tops beside the
      // stem — PR #2116's third pass, where they were out at the hips' width
      // and from behind the arms hung straight beside the hips.
      const [plus, minus] = joints.grip;
      expect(minus.x, posture).toBe(-plus.x);
      if (posture === 'upright') {
        expect(plus.x).toBeGreaterThan(0.06);
        expect(plus.x).toBeLessThan(0.12);
      } else {
        expect(plus.x, posture).toBeCloseTo(RIDER_HALF_WIDTH_METRES, 12);
      }
    }
  });

  it('is the hoods, seated, when no stance is given', () => {
    for (const angle of [0, 1.3, Math.PI, 5]) {
      const before = riderJoints(angle, emptyRiderJoints(), 0.1);
      const hoods = riderJoints(
        angle,
        emptyRiderJoints(),
        0.1,
        stanceOf('hoods', emptyRiderStance()),
      );
      expect(hoods).toEqual(before);
    }
  });

  it('takes a standing rider out of the saddle and forward, with the knee still bent at the bottom of every stroke', () => {
    const seated = riderJoints(0, emptyRiderJoints(), 0);
    // The thigh and the shin, read where the seated leg reaches its ankle: the
    // top. #2849: the ankle, above the pedal, since the foot is drawn.
    const shin = apart(seated.knee[0], seated.ankle[0]);
    const thigh = apart({ ...seated.hips, x: seated.knee[0].x }, seated.knee[0]);
    const stance = stanceOf('standing', emptyRiderStance());
    for (let angle = 0; angle < 2 * Math.PI; angle += 0.05) {
      const joints = riderJoints(angle, emptyRiderJoints(), 0, stance);
      // The hips are forward of where the saddle holds them.
      expect(joints.hips.z).toBeGreaterThan(seated.hips.z + 0.15);
      for (const index of [0, 1] as const) {
        // Each leg's two-bone solve reached its ankle: the shin is its own
        // length, not stretched past it, and the leg is never straight.
        const knee = joints.knee[index];
        const ankle = joints.ankle[index];
        expect(apart(knee, ankle)).toBeCloseTo(shin, 9);
        expect(apart({ ...joints.hips, x: knee.x }, ankle)).toBeLessThan(thigh + shin - 0.01);
      }
    }
  });

  it('lowers the shoulders in the drops and raises them on the tops', () => {
    const shoulders = (posture: DrawnPosture): number =>
      riderJoints(0, emptyRiderJoints(), 0, stanceOf(posture, emptyRiderStance())).shoulders.y;
    expect(shoulders('drops')).toBeLessThan(shoulders('hoods') - 0.05);
    expect(shoulders('upright')).toBeGreaterThan(shoulders('hoods') + 0.02);
  });

  // The owner's ruling of 2026-11-03: from the chase camera behind, the drops
  // and the tops looked like the hoods. These are the minimums they are held
  // apart by; `realistic-textures.test.ts` measures the same on the drawn body.
  const backOf = (posture: DrawnPosture): { angle: number; length: number } => {
    const { hips, shoulders } = riderJoints(
      0,
      emptyRiderJoints(),
      0,
      stanceOf(posture, emptyRiderStance()),
    );
    const up = shoulders.y - hips.y;
    const along = shoulders.z - hips.z;
    return { angle: (Math.atan2(up, along) * 180) / Math.PI, length: Math.hypot(up, along) };
  };

  it('reads from behind: the back at least 20° flatter in the drops and 5° more upright on the tops than on the hoods', () => {
    const hoods = backOf('hoods');
    expect(hoods.angle - backOf('drops').angle).toBeGreaterThan(20);
    // ⚠️ 12° until PR #2116's third pass, which raised the hoods' back from
    // 48° to 58° so the arm reaches the hood rather than folding to it. The
    // tops read by their hands beside the stem since then, not by the back.
    expect(backOf('upright').angle - hoods.angle).toBeGreaterThan(5);
    // The owner's ruling of 2026-11-04: the aero tuck's back is flat — 30°
    // flatter than the hoods and 8° flatter than the drops, at the least.
    expect(hoods.angle - backOf('aero').angle).toBeGreaterThan(30);
    expect(backOf('drops').angle - backOf('aero').angle).toBeGreaterThan(8);
    // Only the angle changes: the back is its own length within a centimetre.
    for (const posture of ['upright', 'drops', 'aero'] as const) {
      expect(Math.abs(backOf(posture).length - hoods.length), posture).toBeLessThan(0.01);
    }
  });

  it('lifts the head on the tops, and further in the drops and the tuck to look up the road, and leaves it on the hoods', () => {
    // PR #2116's second pass: the drops and the tuck used to turn the head
    // DOWN from a back near level, which put the face at the road under the
    // front wheel and the back of the skull over the helmet's rim.
    const pitch = (posture: DrawnPosture): number =>
      (stanceOf(posture, emptyRiderStance()).headPitch * 180) / Math.PI;
    expect(pitch('hoods')).toBe(0);
    expect(pitch('standing')).toBe(0);
    expect(pitch('upright')).toBeLessThan(-5);
    expect(pitch('drops')).toBeLessThan(-20);
    expect(pitch('aero')).toBeLessThan(pitch('drops'));
    // Blended with the rest: half-way from the hoods is half the drops' turn.
    const half = blendStance(
      stanceOf('hoods', emptyRiderStance()),
      stanceOf('drops', emptyRiderStance()),
      0.5,
      emptyRiderStance(),
    );
    expect(half.headPitch).toBeCloseTo(stanceOf('drops', emptyRiderStance()).headPitch / 2, 12);
  });

  it('turns the tuck’s elbows furthest back and the tops’ hands furthest down, and blends both — #2148', () => {
    // Refs #2148: dropping `elbowBack` from `blendStance`, or the tuck's
    // `elbowBack` set to nought, passed every test. PR #2116's second pass adds
    // the hand's angle, which the same two mutations would pass by too. Since
    // the third pass it is `handDown`, the hand's own line below the
    // bicycle's horizontal, and steepest on the tops, over the bar.
    const of = (posture: DrawnPosture) => stanceOf(posture, emptyRiderStance());
    for (const posture of ['upright', 'hoods', 'drops', 'standing'] as const) {
      expect(of('aero').elbowBack, posture).toBeGreaterThan(of(posture).elbowBack);
    }
    for (const posture of ['hoods', 'drops', 'aero', 'standing'] as const) {
      expect(of('upright').handDown, posture).toBeGreaterThan(of(posture).handDown);
    }
    // Drops' elbows in, not out to the side: the owner's "chicken wings".
    expect(of('drops').elbowOut).toBeLessThan(of('hoods').elbowOut);
    // Blended as every other figure is: half-way is half of each.
    const half = blendStance(of('hoods'), of('aero'), 0.5, emptyRiderStance());
    expect(half.elbowBack).toBeCloseTo((of('hoods').elbowBack + of('aero').elbowBack) / 2, 12);
    expect(half.handDown).toBeCloseTo((of('hoods').handDown + of('aero').handDown) / 2, 12);
  });
});

describe('the body’s motion grows with effort, and a standing rider rocks the bicycle — #1999', () => {
  const HALF_PI = Math.PI / 2;

  it('rocks the trunk half as much at the easiest and half as much again at the hardest', () => {
    expect(riderMotion(HALF_PI, 1, 0, emptyRiderMotion(), 0).trunkRoll).toBeCloseTo(
      -TRUNK_ROCK_RADIANS / 2,
      12,
    );
    expect(riderMotion(HALF_PI, 1, 0, emptyRiderMotion(), 1).trunkRoll).toBeCloseTo(
      -1.5 * TRUNK_ROCK_RADIANS,
      12,
    );
    // The default is #625's rock exactly.
    expect(riderMotion(HALF_PI, 1, 0, emptyRiderMotion()).trunkRoll).toBeCloseTo(
      -TRUNK_ROCK_RADIANS,
      12,
    );
  });

  it('nods the head at a hard effort only, with each downstroke', () => {
    expect(riderMotion(HALF_PI, 1, 0, emptyRiderMotion(), 0.5).headNod).toBe(0);
    expect(riderMotion(HALF_PI, 1, 0, emptyRiderMotion(), 0.2).headNod).toBe(0);
    expect(riderMotion(HALF_PI, 1, 0, emptyRiderMotion(), 1).headNod).toBeCloseTo(
      HEAD_NOD_RADIANS,
      12,
    );
    expect(riderMotion(3 * HALF_PI, 1, 0, emptyRiderMotion(), 1).headNod).toBeCloseTo(
      HEAD_NOD_RADIANS,
      12,
    );
    // Between the downstrokes it is up again.
    expect(riderMotion(0, 1, 0, emptyRiderMotion(), 1).headNod).toBeCloseTo(0, 12);
  });

  it('rocks the bicycle away from the downstroke when standing, and not seated', () => {
    const standing = riderMotion(HALF_PI, 1, 0, emptyRiderMotion(), 0.5, 1);
    // `+X`'s pedal going down tips the top toward `−X`: a positive roll.
    expect(standing.bicycleRock).toBeCloseTo(STANDING_BICYCLE_ROCK_RADIANS, 12);
    expect(riderMotion(3 * HALF_PI, 1, 0, emptyRiderMotion(), 0.5, 1).bicycleRock).toBeCloseTo(
      -STANDING_BICYCLE_ROCK_RADIANS,
      12,
    );
    // And the trunk rocks twice as far out of the saddle.
    expect(standing.trunkRoll).toBeCloseTo(-2 * TRUNK_ROCK_RADIANS, 12);
    expect(riderMotion(HALF_PI, 1, 0, emptyRiderMotion(), 0.5, 0).bicycleRock).toBe(0);
  });

  it('swings each elbow out with its own downstroke, further with effort, and not out of the saddle', () => {
    const down = riderMotion(HALF_PI, 1, 0, emptyRiderMotion());
    // `+X`'s downstroke: `+X`'s elbow out, `−X`'s in by as much — each by a
    // SHARE of its position's own turn out (PR #2116's third pass).
    expect(down.elbow[0]).toBeCloseTo(ELBOW_SWING_SHARE, 12);
    expect(down.elbow[1]).toBeCloseTo(-ELBOW_SWING_SHARE, 12);
    const other = riderMotion(3 * HALF_PI, 1, 0, emptyRiderMotion());
    expect(other.elbow[0]).toBeCloseTo(-ELBOW_SWING_SHARE, 12);
    // At the hardest, three quarters of the turn: never all of it, so an
    // elbow never swings in past straight down.
    expect(riderMotion(HALF_PI, 1, 0, emptyRiderMotion(), 1).elbow[0]).toBeCloseTo(
      1.5 * ELBOW_SWING_SHARE,
      12,
    );
    expect(1.5 * ELBOW_SWING_SHARE).toBeLessThan(1);
    // PR #2116's second pass: standing, the doubled trunk rock carries the
    // shoulder out, and an elbow swung out on top of it kicked out past it.
    expect(Math.abs(riderMotion(HALF_PI, 1, 0, emptyRiderMotion(), 0.5, 1).elbow[0])).toBe(0);
    expect(riderMotion(HALF_PI, 1, 0, emptyRiderMotion(), 0.5, 0.5).elbow[0]).toBeCloseTo(
      0.5 * ELBOW_SWING_SHARE,
      12,
    );
    expect(Math.abs(riderMotion(HALF_PI, 0, 0, emptyRiderMotion()).elbow[0])).toBe(0);
  });

  it('rocks nothing with no cadence, standing or not — #349', () => {
    const still = riderMotion(HALF_PI, 0, 0, emptyRiderMotion(), 1, 1);
    expect(Math.abs(still.bicycleRock)).toBe(0);
    expect(Math.abs(still.trunkRoll)).toBe(0);
    expect(Math.abs(still.headNod)).toBe(0);
  });

  it('hands the scene the cadence exactly when the HUD shows one', () => {
    expect(turningCadence({ value: 88, live: true, paired: true })).toBe(88);
    // Stale, and never paired: the HUD shows a dash for both.
    expect(turningCadence({ value: 88, live: false, paired: true })).toBeUndefined();
    expect(turningCadence({ value: undefined, live: false, paired: false })).toBeUndefined();
  });
});

describe('the bars turn about the head tube — #2494', () => {
  const partNamed = (name: string): RiderPart => {
    const found = RIDER_BODY_PARTS.find((each) => each.name === name);
    if (found === undefined) throw new Error(`no ${name}`);
    return found;
  };
  const distanceToAxis = (point: { x: number; y: number; z: number }): number => {
    const { point: on, direction } = STEERING_AXIS;
    const offset = [point.x - on.x, point.y - on.y, point.z - on.z];
    const along =
      (offset[0] ?? 0) * direction.x +
      (offset[1] ?? 0) * direction.y +
      (offset[2] ?? 0) * direction.z;
    return Math.hypot(
      (offset[0] ?? 0) - along * direction.x,
      (offset[1] ?? 0) - along * direction.y,
      (offset[2] ?? 0) - along * direction.z,
    );
  };

  it('turns about a 72° head tube, drawn on the axis, that passes through the front hub', () => {
    const { direction } = STEERING_AXIS;
    expect(Math.hypot(direction.x, direction.y, direction.z)).toBeCloseTo(1, 12);
    // 72° from the road, pointing down the tube.
    expect(Math.atan2(-direction.y, direction.z)).toBeCloseTo((72 * Math.PI) / 180, 12);
    // The head tube is drawn along it: its middle is on the axis and it is tipped by it.
    const headTube = partNamed('head tube');
    expect(distanceToAxis(headTube)).toBeLessThan(1e-9);
    expect(headTube.pitch).toBeCloseTo(Math.atan2(direction.z, direction.y) - Math.PI, 9);
    // The front wheel turns about its own middle, within 5 mm.
    expect(distanceToAxis(partNamed('front wheel'))).toBeLessThan(0.005);
  });

  it('turns the fork, the front wheel and the whole bar, the arms toward their hands, and nothing else', () => {
    const whole = RIDER_BODY_PARTS.filter((each) => each.steers === 'whole').map(
      (each) => each.name,
    );
    expect(whole.sort()).toEqual(
      [
        'front wheel',
        'fork -1',
        'fork 1',
        'bar tops',
        'bar bend -1',
        'bar bend 1',
        'bar drop -1',
        'bar drop 1',
        'bar hood -1',
        'bar hood 1',
      ].sort(),
    );
    const graded = RIDER_BODY_PARTS.filter((each) => each.steers === 'toward-end');
    expect(graded.map((each) => each.name).sort()).toEqual(['arm -1', 'arm 1']);
    for (const name of ['rear wheel', 'head tube', 'top tube', 'down tube', 'saddle', 'torso']) {
      expect(partNamed(name).steers, name).toBeUndefined();
    }
  });

  it('turns a point about the axis by the steer, to the rider’s right for a positive one, keeping its distance', () => {
    const tip = { x: 0.2, y: 0.91, z: 0.34 };
    const turned = steeredPoint(tip, 0.3, { x: 0, y: 0, z: 0 });
    // The left (`+X`) end of the bar comes forward and the bar points right.
    expect(turned.z).toBeGreaterThan(tip.z);
    expect(turned.x).toBeLessThan(tip.x);
    expect(distanceToAxis(turned)).toBeCloseTo(distanceToAxis(tip), 12);
    const { point } = STEERING_AXIS;
    const from = (each: { x: number; y: number; z: number }): number =>
      Math.hypot(each.x - point.x, each.y - point.y, each.z - point.z);
    expect(from(turned)).toBeCloseTo(from(tip), 12);
    // A point on the axis stays, and a nought steer moves nothing.
    expect(steeredPoint(point, 0.4, { x: 0, y: 0, z: 0 })).toEqual(point);
    expect(steeredPoint(tip, 0, { x: 0, y: 0, z: 0 })).toEqual(tip);
    // And back by the opposite steer.
    const back = steeredPoint(turned, -0.3, { x: 0, y: 0, z: 0 });
    expect(back.x).toBeCloseTo(tip.x, 12);
    expect(back.y).toBeCloseTo(tip.y, 12);
    expect(back.z).toBeCloseTo(tip.z, 12);
  });
});

describe('#2839 — the stylised rider has a female shape too', () => {
  const female = RIDER_UPPER_BODY_PARTS_FEMALE;
  const male = RIDER_UPPER_BODY_PARTS;
  const named = (parts: readonly RiderPart[], name: string): RiderPart => {
    const found = parts.find((each) => each.name === name);
    if (found === undefined) throw new Error(`no part ${name}`);
    return found;
  };

  it('is a shape for each body the store names, and they are two shapes', () => {
    expect(RIDER_UPPER_BODY_PARTS_BY_BODY.female).toBe(female);
    expect(RIDER_UPPER_BODY_PARTS_BY_BODY.male).toBe(male);
    expect(female).not.toEqual(male);
  });

  it('is narrower across the shoulders, slimmer, and wears a ponytail the other does not', () => {
    const shoulder = (parts: readonly RiderPart[]): number =>
      Math.max(...parts.filter((each) => each.name.startsWith('arm ')).map((arm) => arm.x));
    expect(shoulder(female)).toBeLessThan(shoulder(male));
    const width = (parts: readonly RiderPart[]): number =>
      (named(parts, 'torso').solid as { readonly width: number }).width;
    expect(width(female)).toBeLessThan(width(male));
    expect(male.some((each) => each.name === 'ponytail')).toBe(false);
    const ponytail = named(female, 'ponytail');
    // It hangs BEHIND the helmet and below its top: seen from the chase camera.
    const helmet = named(female, 'helmet');
    expect(ponytail.z).toBeLessThan(helmet.z);
    expect(ponytail.y).toBeLessThan(helmet.y);
  });

  it('is no taller and no wider than the other rider, so nothing sized from a rider changes', () => {
    for (const each of female) {
      expect(each.y + reachOf(each.solid), each.name).toBeLessThanOrEqual(
        RIDER_HEIGHT_METRES + 1e-9,
      );
      for (const point of centreline(each)) {
        expect(Math.abs(point.x), each.name).toBeLessThanOrEqual(RIDER_HALF_WIDTH_METRES);
      }
    }
  });

  it('keeps the helmet, the hips and the hands where the other rider has them', () => {
    expect(named(female, 'helmet')).toEqual(named(male, 'helmet'));
    const arms = female.filter((each) => each.name.startsWith('arm '));
    expect(arms).toHaveLength(2);
    for (const arm of arms) {
      // The hand turns with the bar, as the other rider's does (#2494).
      expect(arm.steers).toBe('toward-end');
      const lowest = centreline(arm).reduce((a, b) => (a.y < b.y ? a : b));
      expect(distanceToBar(lowest, Math.sign(arm.x) as 1 | -1)).toBeLessThan(0.05);
    }
    expect(named(female, 'torso').y).toBe(named(male, 'torso').y);
    expect(named(female, 'torso').z).toBe(named(male, 'torso').z);
  });

  it('wears the kit in the same roles: a jersey and the darker limb colour, and no third colour', () => {
    expect(new Set(female.map((each) => each.colour))).toEqual(
      new Set([RIDER_PALETTE.jersey, RIDER_PALETTE.limb]),
    );
    expect(named(female, 'ponytail').colour).toBe(RIDER_PALETTE.limb);
  });
});

describe('#3211 — the realistic world’s stand-in rider', () => {
  const { male, female } = RIDER_STAND_IN_PARTS_BY_BODY;
  const named = (parts: readonly RiderPart[], name: string): RiderPart => {
    const found = parts.find((each) => each.name === name);
    if (found === undefined) throw new Error(`no part ${name}`);
    return found;
  };
  /** A part's two ends along its own length, placed: a tube's, or a trunk's first and last ring. */
  const endsOf = (
    each: RiderPart,
  ): readonly [{ x: number; y: number; z: number }, { x: number; y: number; z: number }] => {
    const solid = each.solid;
    const [low, high] =
      solid.shape === 'lathe'
        ? [solid.rings[0]?.[1] ?? NaN, solid.rings.at(-1)?.[1] ?? NaN]
        : solid.shape === 'tube'
          ? [-solid.length / 2, solid.length / 2]
          : [NaN, NaN];
    // As the renderer turns a part: pitched, and then rolled.
    const at = (along: number): { x: number; y: number; z: number } => ({
      x: each.x - along * Math.cos(each.pitch) * Math.sin(each.roll),
      y: each.y + along * Math.cos(each.pitch) * Math.cos(each.roll),
      z: each.z + along * Math.sin(each.pitch),
    });
    return [at(low), at(high)];
  };
  /** How high a part reaches, exactly: its own solid, pitched about `+X`. */
  const topOf = (each: RiderPart): number => {
    const solid = each.solid;
    const cos = Math.abs(Math.cos(each.pitch));
    const sin = Math.abs(Math.sin(each.pitch));
    if (solid.shape === 'ellipsoid') {
      return each.y + Math.hypot((solid.height / 2) * cos, (solid.depth / 2) * sin);
    }
    if (solid.shape === 'lathe') {
      return (
        each.y +
        Math.max(
          ...solid.rings.map(
            ([halfWidth, height]) =>
              height * Math.cos(each.pitch) + halfWidth * solid.depthShare * sin,
          ),
        )
      );
    }
    return each.y + reachOf(solid);
  };
  /** How far from the bicycle's plane a part reaches. */
  const widthOf = (each: RiderPart): number => {
    const solid = each.solid;
    if (solid.shape === 'lathe') return Math.max(...solid.rings.map(([halfWidth]) => halfWidth));
    if (solid.shape === 'ellipsoid') return solid.width / 2;
    if (solid.shape === 'tube') {
      return Math.max(...endsOf(each).map(({ x }) => Math.abs(x))) + solid.radius;
    }
    return Math.abs(each.x) + reachOf(solid);
  };

  it('is a shape for each body, and neither is the stylised rider’s', () => {
    expect(female).not.toEqual(male);
    for (const parts of [male, female]) {
      // A trunk turned from an outline and a helmet longer than it is wide:
      // the box and the ball are what the stylised rider is.
      expect(parts.some((each) => each.solid.shape === 'box')).toBe(false);
      expect(parts.some((each) => each.solid.shape === 'ball')).toBe(false);
      expect(parts.filter((each) => each.solid.shape === 'lathe')).toHaveLength(3);
      const helmet = named(parts, 'helmet').solid;
      if (helmet.shape !== 'ellipsoid') throw new Error('the helmet is not an ellipsoid');
      expect(helmet.depth).toBeGreaterThan(helmet.width);
      for (const each of parts) {
        for (const size of sizesOf(each.solid)) expect(size, each.name).toBeGreaterThan(0);
      }
    }
  });

  it('is the realistic body’s height and width, and the stylised rider is not made taller by it — #5003', () => {
    // What the realistic body measures on the hoods, off its own mesh: its
    // helmet's top, and its elbows' outsides. `belts-before-ride.test.ts`
    // §"#5003" holds the joints to its skeleton.
    const [tall, wide] = [1.733, 0.29];
    for (const parts of [male, female]) {
      const top = Math.max(...parts.map(topOf));
      expect(top).toBeLessThanOrEqual(tall + 0.01);
      expect(top).toBeGreaterThan(tall - 0.03);
      expect(Math.max(...parts.map(widthOf))).toBeLessThanOrEqual(wide);
    }
    expect(Math.max(...male.map(widthOf))).toBeGreaterThan(wide - 0.03);
    // Everything sized from the rider's own avatar is as it was.
    expect(RIDER_HEIGHT_METRES).toBeCloseTo(1.515, 9);
    expect(Math.max(...RIDER_BODY_PARTS.map(topOf))).toBeLessThanOrEqual(RIDER_HEIGHT_METRES);
  });

  it('has a trunk in one piece from the saddle to the helmet: hips, back and neck', () => {
    for (const parts of [male, female]) {
      const [hips, back, neck] = ['hips', 'back', 'neck'].map((name) => named(parts, name));
      if (hips === undefined || back === undefined || neck === undefined) throw new Error('trunk');
      const rings = (each: RiderPart): readonly (readonly [number, number])[] =>
        each.solid.shape === 'lathe' ? each.solid.rings : [];
      // Each piece starts on the ring the one below ended on, so no gap shows.
      expect(rings(back)[0]).toEqual(rings(hips).at(-1));
      expect(rings(neck)[0]).toEqual(rings(back).at(-1));
      // Every ring above the one before: an outline that never folds back.
      for (const each of [hips, back, neck]) {
        const heights = rings(each).map(([, height]) => height);
        expect(heights).toEqual([...heights].sort((a, b) => a - b));
      }
      // The hips are on the saddle, where the legs start; the neck ends inside the helmet.
      const [seat] = endsOf(hips);
      expect(Math.hypot(seat.y - UPPER_BODY_PIVOT.y, seat.z - UPPER_BODY_PIVOT.z)).toBeLessThan(
        0.1,
      );
      const [, crown] = endsOf(neck);
      const helmet = named(parts, 'helmet');
      expect(Math.hypot(crown.y - helmet.y, crown.z - helmet.z)).toBeLessThan(0.09);
      // Widest at the shoulders, narrower at the waist and at the collar: a
      // back, not a box.
      const widths = rings(back).map(([halfWidth]) => halfWidth);
      const widest = Math.max(...widths);
      expect(widths.indexOf(widest)).toBeGreaterThan(0);
      expect(widths.indexOf(widest)).toBeLessThan(widths.length - 1);
      expect(widths[0]).toBeLessThan(widest - 0.03);
      expect(widths.at(-1)).toBeLessThan(widest / 2);
      // And the shoulders cover the arms' open ends.
      for (const arm of parts.filter((each) => each.name.startsWith('upper arm '))) {
        if (arm.solid.shape !== 'tube') throw new Error('an arm is not a tube');
        expect(arm.solid.open).toBe(true);
        expect(Math.abs(endsOf(arm)[0].x) + arm.solid.radius).toBeLessThan(widest);
      }
    }
    const shoulders = (parts: readonly RiderPart[]): number =>
      Math.max(...parts.filter((each) => each.name.startsWith('upper arm ')).map((arm) => arm.x));
    expect(shoulders(female)).toBeLessThan(shoulders(male));
  });

  it('bends each arm at the elbow, with the hand on the bar and turning with it', () => {
    for (const parts of [male, female]) {
      for (const side of [-1, 1] as const) {
        const upper = named(parts, `upper arm ${String(side)}`);
        const forearm = named(parts, `forearm ${String(side)}`);
        const [, elbow] = endsOf(upper);
        const [joint, hand] = endsOf(forearm);
        for (const axis of ['x', 'y', 'z'] as const) {
          expect(joint[axis], axis).toBeCloseTo(elbow[axis], 9);
        }
        // Bent, back and out: the elbow is off the line from the shoulder to the hand.
        const [shoulder] = endsOf(upper);
        const share = (shoulder.y - elbow.y) / (shoulder.y - hand.y);
        expect(elbow.z).toBeLessThan(shoulder.z + share * (hand.z - shoulder.z) - 0.05);
        expect(side * elbow.x).toBeGreaterThan(
          side * (shoulder.x + share * (hand.x - shoulder.x)) + 0.03,
        );
        expect(distanceToBar(hand, side)).toBeLessThan(0.05);
        // #2494: the hand turns with the bar and the elbow does not.
        expect(forearm.steers).toBe('toward-end');
        expect(upper.steers).toBeUndefined();
      }
    }
  });

  it('wears the kit’s jersey on its back and upper arms, and is dressed as the realistic body elsewhere', () => {
    for (const parts of [male, female]) {
      const jersey = parts.filter((each) => each.colour === RIDER_PALETTE.jersey);
      expect(jersey.map((each) => each.name).sort()).toEqual([
        'back',
        'upper arm -1',
        'upper arm 1',
      ]);
      // The kit's darker colour is the stylised rider's helmet and legs: not worn here.
      expect(parts.some((each) => each.colour === RIDER_PALETTE.limb)).toBe(false);
      expect(named(parts, 'helmet').colour).toBe(STAND_IN_PALETTE.helmet);
      expect(named(parts, 'hips').colour).toBe(STAND_IN_PALETTE.shorts);
      expect(named(parts, 'neck').colour).toBe(STAND_IN_PALETTE.skin);
      expect(named(parts, 'forearm 1').colour).toBe(STAND_IN_PALETTE.skin);
    }
    expect(named(female, 'ponytail').colour).toBe(STAND_IN_PALETTE.hair);
    expect(male.some((each) => each.name === 'ponytail')).toBe(false);
    // Four colours, each its own: a helmet lighter than the skin, shorts darker than the hair.
    expect(new Set(Object.values(STAND_IN_PALETTE)).size).toBe(4);
  });

  it('rides the stylised bicycle, part for part, built from fewer triangles', () => {
    expect(RIDER_STAND_IN_BICYCLE_PARTS).toHaveLength(RIDER_BICYCLE_PARTS.length);
    let opened = 0;
    let coarsened = 0;
    RIDER_STAND_IN_BICYCLE_PARTS.forEach((standIn, index) => {
      const stylised = RIDER_BICYCLE_PARTS[index];
      if (stylised === undefined) throw new Error('no part');
      // The same part in the same place, colour and steer: only how it is built differs.
      const { solid, ...placing } = standIn;
      const { solid: was, ...placed } = stylised;
      expect(placing, standIn.name).toEqual(placed);
      if (solid.shape === 'tube') {
        expect(solid, standIn.name).toEqual({ ...was, open: true });
        opened += 1;
      } else if (solid.shape === 'bend') {
        expect(solid, standIn.name).toEqual({ ...was, coarse: true });
        coarsened += 1;
      } else {
        expect(solid, standIn.name).toEqual(was);
      }
    });
    // Not vacuous: the frame's tubes and both of the bar's bends.
    expect(opened).toBeGreaterThan(10);
    expect(coarsened).toBe(2);
    // And the stylised world's own bicycle is built as it was.
    for (const each of RIDER_BICYCLE_PARTS) {
      expect(each.solid, each.name).not.toHaveProperty('open');
      expect(each.solid, each.name).not.toHaveProperty('coarse');
    }
  });

  it('gives each leg bone its dress in the order the bones are solved in', () => {
    const bones = legBones(0);
    expect(STAND_IN_LEGS).toHaveLength(bones.length);
    bones.forEach((bone, index) => {
      const leg = STAND_IN_LEGS[index];
      if (leg === undefined) throw new Error('no leg');
      const thigh = bone.name.startsWith('thigh');
      // #2849: a foot at the stylised foot's own girth, so the ball of the foot
      // is still on the pedal. #5003: as pale as the realistic body's shoe.
      if (bone.name.startsWith('foot')) {
        expect(leg, bone.name).toEqual({ colour: STAND_IN_PALETTE.helmet, girth: 1 });
        return;
      }
      expect(leg.colour, bone.name).toBe(thigh ? STAND_IN_PALETTE.shorts : STAND_IN_PALETTE.skin);
      // A thigh thicker than the stylised leg and a shin thinner, and both a leg.
      if (thigh) expect(leg.girth).toBeGreaterThan(1);
      else expect(leg.girth).toBeLessThan(1);
      expect(leg.girth * LIMB_RADIUS_METRES).toBeGreaterThan(0.03);
      expect(leg.girth * LIMB_RADIUS_METRES).toBeLessThan(0.09);
    });
  });
});
