// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #2454: a crash in a Delivery round is drawn — the rider goes down where
 * they are and gets back up on the bike — and under reduced motion is a still
 * crash pose. The first half reads `crash-look.ts`' own timeline; the second
 * draws it through `scene.ts` §`sceneFrame` and reads the rider's marker back.
 */

import { describe, expect, it } from 'vitest';

import { metres, metresPerSecond, seconds } from '@onyourleft/domain';

import type { RiderMarker } from '../port';
import { northRoute } from '../route-fixtures-testing';
import { sceneFrame, type SceneInput } from '../scene';
import { atStartLine } from '../simulation';
import { corridorOrigin } from '../terrain';
import {
  CRASH_FALL_SECONDS,
  CRASH_LEAN_RADIANS,
  CRASH_LIFT_AT_SECONDS,
  CRASH_LIFT_SECONDS,
  CRASH_LIFTED_SECONDS,
  CRASH_REBOUND_BOUNCE_SECONDS,
  CRASH_REBOUND_BOUNCES,
  CRASH_REBOUND_RADIANS,
  CRASH_RISE_AT_SECONDS,
  CRASH_RISE_SECONDS,
  CRASH_SEATED_SECONDS,
  CRASH_SECONDS,
  CRASH_THROWN_SECONDS,
  crashBodyShare,
  crashFrom,
  crashHeldShare,
  crashRebound,
  crashShare,
  crashSideFor,
  crashedRoll,
} from './crash-look';

const FPS = 60;

/** The share at every 60 Hz frame from the crash to past its end. */
function timeline(reducedMotion: boolean): (number | undefined)[] {
  const out: (number | undefined)[] = [];
  for (let frame = 0; frame <= (CRASH_SECONDS + 0.2) * FPS; frame += 1) {
    out.push(crashShare(frame / FPS, reducedMotion));
  }
  return out;
}

describe('the crash’s timeline — crashShare', () => {
  it('falls from the bike, lies, and gets back on in about 3 s — #3022, ADR 0094 D-10.3', () => {
    expect(CRASH_SECONDS).toBeCloseTo(3, 12);
    expect(crashShare(0, false)).toBe(0);
    expect(crashShare(CRASH_FALL_SECONDS / 2, false)).toBeCloseTo(0.25, 12);
    expect(crashShare(CRASH_FALL_SECONDS, false)).toBe(1);
    expect(crashShare((CRASH_FALL_SECONDS + CRASH_RISE_AT_SECONDS) / 2, false)).toBe(1);
    expect(crashShare(CRASH_RISE_AT_SECONDS, false)).toBe(1);
    // The bicycle lies until the rider lifts it, half way up half way through the lift…
    expect(crashShare(CRASH_LIFT_AT_SECONDS, false)).toBe(1);
    expect(crashShare(CRASH_LIFT_AT_SECONDS + CRASH_LIFT_SECONDS / 2, false)).toBeCloseTo(0.5, 12);
    // …and on its wheels from there while the rider gets back on: still a crash, at nought.
    expect(crashShare(CRASH_LIFTED_SECONDS, false)).toBe(0);
    expect(crashShare(CRASH_SEATED_SECONDS, false)).toBe(0);
    expect(crashShare(CRASH_SECONDS - 1e-9, false)).toBe(0);
    // Over: the ride is drawn as it is.
    expect(crashShare(CRASH_SECONDS, false)).toBeUndefined();
    expect(crashShare(10, false)).toBeUndefined();
  });

  it('moves by a bounded amount a frame: no jump going down, or getting back up', () => {
    const shares = timeline(false);
    let largest = 0;
    for (let index = 1; index < shares.length; index += 1) {
      largest = Math.max(largest, Math.abs((shares[index] ?? 0) - (shares[index - 1] ?? 0)));
    }
    // The fall's last frame is its fastest: 2·(1/60)/0.45 ≈ 0.074 of the way.
    expect(largest).toBeLessThan(0.15);
    expect(largest).toBeGreaterThan(0);
  });

  it('is a still crash pose under reduced motion: down or up, never between', () => {
    const shares = timeline(true);
    expect(shares.every((share) => share === undefined || share === 1)).toBe(true);
    expect(crashShare(0, true)).toBe(1);
    expect(crashShare(CRASH_RISE_AT_SECONDS - 1e-6, true)).toBe(1);
    // Over as the rider is up: never an upright pose that the HUD still calls "Crashed".
    expect(crashShare(CRASH_RISE_AT_SECONDS, true)).toBeUndefined();
    expect(crashShare((CRASH_RISE_AT_SECONDS + CRASH_SECONDS) / 2, true)).toBeUndefined();
    expect(crashShare(CRASH_SECONDS, true)).toBeUndefined();
  });

  it('draws nothing before the crash or for a time that is not a number', () => {
    for (const time of [-0.01, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(crashShare(time, false)).toBeUndefined();
      expect(crashShare(time, true)).toBeUndefined();
    }
  });
});

describe('getting back on takes its time — #3022', () => {
  it('lifts the bicycle over thirty frames and more, the rider up off the road first and back on after', () => {
    const lifting = timeline(false).filter(
      (share, frame) =>
        frame / FPS > CRASH_RISE_AT_SECONDS && share !== undefined && share > 0.02 && share < 0.98,
    );
    expect(lifting.length).toBeGreaterThanOrEqual(24);
    expect(CRASH_SECONDS).toBeCloseTo(CRASH_RISE_AT_SECONDS + CRASH_RISE_SECONDS, 12);
    // Up off the road before the lift, and on the saddle after it, in that order.
    expect(CRASH_RISE_AT_SECONDS).toBeLessThan(CRASH_LIFT_AT_SECONDS);
    expect(CRASH_LIFTED_SECONDS).toBeLessThan(CRASH_SEATED_SECONDS);
    expect(CRASH_SEATED_SECONDS).toBeLessThan(CRASH_SECONDS);
  });
});

describe('the body’s share of the clip is not the roll’s — crashBodyShare', () => {
  it('is wholly the clip’s from the moment it is thrown until it is back on the saddle', () => {
    expect(crashBodyShare(0)).toBe(0);
    expect(crashBodyShare(CRASH_THROWN_SECONDS)).toBe(1);
    expect(crashBodyShare(CRASH_FALL_SECONDS)).toBe(1);
    expect(crashBodyShare(CRASH_RISE_AT_SECONDS)).toBe(1);
    expect(crashBodyShare(CRASH_LIFT_AT_SECONDS)).toBe(1);
    expect(crashBodyShare(CRASH_LIFTED_SECONDS)).toBe(1);
    expect(crashBodyShare(CRASH_SEATED_SECONDS)).toBe(1);
    // Thrown, the bicycle is not a third of the way down: the roll's share would leave the
    // body two thirds on the saddle while the clip has it leaving.
    expect(crashShare(CRASH_THROWN_SECONDS, false)).toBeLessThan(0.31);
    // Eased back onto the ride's pose from the saddle to the end.
    expect(crashBodyShare((CRASH_SEATED_SECONDS + CRASH_SECONDS) / 2)).toBeCloseTo(0.5, 12);
    expect(crashBodyShare(CRASH_SECONDS - 1e-9)).toBeCloseTo(0, 6);
  });

  it('leaves the bicycle before the bicycle is down, moves by a bounded amount a frame, and ends with the crash', () => {
    let largest = 0;
    let last = 0;
    for (let frame = 0; frame <= (CRASH_SECONDS + 0.2) * FPS; frame += 1) {
      const seconds = frame / FPS;
      const body = crashBodyShare(seconds);
      const roll = crashShare(seconds, false);
      // Drawn exactly as long as the crash is.
      expect(body === undefined).toBe(roll === undefined);
      if (seconds <= CRASH_FALL_SECONDS) expect(body ?? 0).toBeGreaterThanOrEqual(roll ?? 0);
      largest = Math.max(largest, Math.abs((body ?? 0) - last));
      last = body ?? 0;
    }
    expect(largest).toBeGreaterThan(0);
    expect(largest).toBeLessThan(0.15);
    for (const time of [-0.01, Number.NaN, Number.POSITIVE_INFINITY, CRASH_SECONDS]) {
      expect(crashBodyShare(time)).toBeUndefined();
    }
  });
});

describe('the bicycle lands with weight — crashRebound', () => {
  it('lifts a little way back off the road as it lands, and lies still well before the rise', () => {
    expect(crashRebound(0)).toBe(0);
    expect(crashRebound(CRASH_FALL_SECONDS / 2)).toBe(0);
    expect(crashRebound(CRASH_FALL_SECONDS)).toBe(0);
    const DEGREE = Math.PI / 180;
    let highest = 0;
    let largest = 0;
    let last = 0;
    for (let frame = 0; frame <= CRASH_SECONDS * FPS; frame += 1) {
      const lift = crashRebound(frame / FPS);
      // Off the road, never into it.
      expect(lift).toBeGreaterThanOrEqual(0);
      highest = Math.max(highest, lift);
      largest = Math.max(largest, Math.abs(lift - last));
      last = lift;
    }
    // A bicycle on tarmac, not a ball: between two and four degrees at its highest.
    expect(highest).toBeGreaterThan(2 * DEGREE);
    expect(highest).toBeLessThan(4 * DEGREE);
    expect(highest).toBeLessThan(CRASH_REBOUND_RADIANS);
    // No jump: under two degrees a frame, coming to rest included.
    expect(largest).toBeLessThan(2 * DEGREE);
    // The second bounce is lower than the first, and the third lower again.
    const top = (bounce: number): number =>
      crashRebound(CRASH_FALL_SECONDS + (bounce + 0.5) * CRASH_REBOUND_BOUNCE_SECONDS);
    expect(top(1)).toBeLessThan(top(0) / 3);
    expect(top(2)).toBeLessThan(top(1) / 3);
    expect(top(2)).toBeGreaterThan(0);
    // Still from there on, with a third of a second to spare before the rider starts up.
    const still = CRASH_FALL_SECONDS + CRASH_REBOUND_BOUNCES * CRASH_REBOUND_BOUNCE_SECONDS;
    expect(crashRebound(still)).toBe(0);
    expect(crashRebound(CRASH_RISE_AT_SECONDS)).toBe(0);
    expect(CRASH_RISE_AT_SECONDS - still).toBeGreaterThan(0.2);
    expect(crashRebound(Number.NaN)).toBe(0);
  });

  it('is taken off the lean, on whichever side the bicycle fell', () => {
    const ride = { bicycle: 0, body: 0 };
    const lift = 0.05;
    expect(crashedRoll(ride, 1, 1, lift).bicycle).toBeCloseTo(CRASH_LEAN_RADIANS - lift, 12);
    expect(crashedRoll(ride, 1, -1, lift).bicycle).toBeCloseTo(-(CRASH_LEAN_RADIANS - lift), 12);
    // None unless given: #2475's roll, to the bit.
    expect(crashedRoll(ride, 1, 1)).toEqual({ bicycle: CRASH_LEAN_RADIANS, body: 0 });
  });
});

describe('a crash while one is drawn — crashFrom', () => {
  it('keeps the crash being drawn, so a rider already down does not jump up to fall again', () => {
    const first = crashFrom(undefined, 1_000, 1, false);
    expect(first).toEqual({ atMs: 1_000, side: 1 });
    expect(crashFrom(first, 1_000 + 500, -1, false)).toBe(first);
    expect(crashFrom(first, 1_000 + CRASH_SECONDS * 1000 - 1, -1, false)).toBe(first);
    // Once it is over, the next is drawn from its own start.
    expect(crashFrom(first, 1_000 + CRASH_SECONDS * 1000, -1, false)).toEqual({
      atMs: 1_000 + CRASH_SECONDS * 1000,
      side: -1,
    });
  });

  it('ends a crash under reduced motion where its pose ends, so the next one just after is drawn', () => {
    const first = crashFrom(undefined, 1_000, 1, true);
    const justAfter = 1_000 + CRASH_RISE_AT_SECONDS * 1000 + 1;
    // The pose is over by then…
    expect(crashShare((justAfter - first.atMs) / 1000, true)).toBeUndefined();
    // …and so the crash: the next is drawn from its own start, not swallowed by the first.
    expect(crashFrom(first, justAfter, -1, true)).toEqual({ atMs: justAfter, side: -1 });
    expect(crashFrom(first, justAfter - 2, -1, true)).toBe(first);
  });
});

describe('which way, and how far — crashSideFor and crashedRoll', () => {
  it('falls toward the edge of the road the rider’s lane is on, the right from the middle', () => {
    expect(crashSideFor(-1.75)).toBe(-1);
    expect(crashSideFor(0)).toBe(1);
    expect(crashSideFor(1.75)).toBe(1);
  });

  it('is the ride’s own roll at nought, and the bicycle on its side with the body along it at one', () => {
    const ride = { bicycle: 0.2, body: -0.05 };
    expect(crashedRoll(ride, 0, 1)).toEqual(ride);
    expect(crashedRoll(ride, 1, 1)).toEqual({ bicycle: CRASH_LEAN_RADIANS, body: 0 });
    expect(crashedRoll(ride, 1, -1)).toEqual({ bicycle: -CRASH_LEAN_RADIANS, body: 0 });
    const half = crashedRoll(ride, 0.5, -1);
    expect(half.bicycle).toBeCloseTo((0.2 - CRASH_LEAN_RADIANS) / 2, 12);
    expect(half.body).toBeCloseTo(-0.025, 12);
  });
});

describe('a crash drawn on the road — scene.ts §SceneInput.riderCrash', () => {
  const route = northRoute(2_000, () => 0);
  const at = 800;

  function markers(extra: Partial<SceneInput>): readonly RiderMarker[] {
    return sceneFrame({
      profile: route,
      origin: corridorOrigin(route),
      state: {
        ...atStartLine(route),
        ride: { speed: metresPerSecond(8), distance: metres(at) },
        ridden: seconds(100),
        bot: {
          state: { speed: metresPerSecond(8), distance: metres(at + 20) },
          distanceOnRoute: metres(at + 20),
          grade: 0 as never,
          power: 200 as never,
        },
      },
      botDistance: at + 20,
      crankAngle: 1,
      pedalling: true,
      steeredLateral: 1.75,
      ...extra,
    }).markers;
  }
  const of = (all: readonly RiderMarker[], kind: RiderMarker['kind']): RiderMarker => {
    const found = all.find((marker) => marker.kind === kind);
    if (found === undefined) throw new Error(`no ${kind}`);
    return found;
  };

  it('lays the rider’s bicycle on its side, the body with it and the stroke stopped, where they were', () => {
    const riding = markers({});
    const down = markers({ riderCrash: { share: 1, side: 1 } });
    const rider = of(down, 'rider');
    expect(rider.lean).toBeCloseTo(CRASH_LEAN_RADIANS, 12);
    expect(rider.bodyLean).toBe(0);
    expect(rider.pedalling).toBe(0);
    // Where they are drawn, and which way they face, are the ride's: the camera does nothing new.
    const was = of(riding, 'rider');
    expect([rider.x, rider.y, rider.z]).toEqual([was.x, was.y, was.z]);
    expect([rider.headingX, rider.headingZ]).toEqual([was.headingX, was.headingZ]);
    // Riding, they were upright and pedalling.
    expect(Math.abs(was.lean)).toBeLessThan(1e-9);
    expect(was.pedalling).toBe(1);
    // Nobody else falls.
    expect(of(down, 'bot')).toEqual(of(riding, 'bot'));
  });

  it('falls to the side it is told, and part of the way at a share between', () => {
    expect(of(markers({ riderCrash: { share: 1, side: -1 } }), 'rider').lean).toBeCloseTo(
      -CRASH_LEAN_RADIANS,
      12,
    );
    const part = of(markers({ riderCrash: { share: 0.5, side: 1 } }), 'rider');
    expect(part.lean).toBeCloseTo(CRASH_LEAN_RADIANS / 2, 9);
    expect(part.pedalling).toBeLessThanOrEqual(0.5);
  });

  it('#2493: carries the crash on the rider’s marker for the clip, only when told how long ago, and on nobody else', () => {
    const played = markers({ riderCrash: { share: 1, side: -1, seconds: 1.1 } });
    expect(of(played, 'rider').crash).toEqual({ seconds: 1.1, side: -1, share: 1 });
    expect(of(played, 'bot').crash).toBeUndefined();
    // With no time — reduced motion — the marker is #2475's still pose, exactly.
    const still = markers({ riderCrash: { share: 1, side: -1 } });
    expect(of(still, 'rider').crash).toBeUndefined();
    expect({ ...of(played, 'rider'), crash: undefined }).toEqual({
      ...of(still, 'rider'),
      crash: undefined,
    });
  });

  it('lands the bicycle with weight when told how long ago, and never in the still pose', () => {
    const landing = CRASH_FALL_SECONDS + CRASH_REBOUND_BOUNCE_SECONDS / 2;
    const lift = crashRebound(landing);
    expect(lift).toBeGreaterThan(0.03);
    const bounced = of(markers({ riderCrash: { share: 1, side: -1, seconds: landing } }), 'rider');
    expect(bounced.lean).toBeCloseTo(-(CRASH_LEAN_RADIANS - lift), 12);
    // Reduced motion hands no time: the pose is still, on the road.
    const still = of(markers({ riderCrash: { share: 1, side: -1 } }), 'rider');
    expect(still.lean).toBeCloseTo(-CRASH_LEAN_RADIANS, 12);
  });

  it('hands the realistic rider the crash’s own time and the body’s own share, not the roll’s', () => {
    // Thrown: the bicycle under a third of the way down, the body wholly the clip's.
    const thrown = of(
      markers({
        riderCrash: {
          share: crashShare(CRASH_THROWN_SECONDS, false) ?? Number.NaN,
          side: 1,
          seconds: CRASH_THROWN_SECONDS,
        },
      }),
      'rider',
    );
    expect(thrown.crash).toEqual({ seconds: CRASH_THROWN_SECONDS, side: 1, share: 1 });
    expect(thrown.lean).toBeLessThan(CRASH_LEAN_RADIANS / 3);
    // Half way through the lift: the bicycle half way, the body still the clip's, at the crash's own time.
    const halfUp = CRASH_LIFT_AT_SECONDS + CRASH_LIFT_SECONDS / 2;
    const rising = of(
      markers({
        riderCrash: { share: crashShare(halfUp, false) ?? Number.NaN, side: 1, seconds: halfUp },
      }),
      'rider',
    );
    expect(rising.crash?.share).toBe(1);
    expect(rising.crash?.seconds).toBe(halfUp);
    expect(rising.lean).toBeCloseTo(CRASH_LEAN_RADIANS / 2, 9);
  });

  it('#2493: straightens the bars of a steered rider as they fall, and lays the crash over the steered pose', () => {
    // Mid lane change: the sway building, so the bars are turned into the move.
    const steering = { steeredSway: 0.5, steeredSwayRate: 2 } as const;
    const riding = of(markers(steering), 'rider');
    const turned = riding.steer ?? 0;
    expect(Math.abs(turned)).toBeGreaterThan(Math.PI / 180);
    // Halfway down, the bars are halfway back to straight, and the clip is carried beside them.
    const half = of(
      markers({ ...steering, riderCrash: { share: 0.5, side: 1, seconds: 0.4 } }),
      'rider',
    );
    expect(half.steer).toBeCloseTo(turned / 2, 12);
    // The body's share is its own: wholly the clip's since it was thrown.
    expect(half.crash).toEqual({ seconds: 0.4, side: 1, share: 1 });
    // The clip's marker is the steered still pose with the crash laid on it, nothing dropped.
    const still = of(markers({ ...steering, riderCrash: { share: 0.5, side: 1 } }), 'rider');
    expect({ ...half, crash: undefined }).toEqual({ ...still, crash: undefined });
    // On the ground the bars point straight; #3022: and they stay straight
    // while the rider lifts the bicycle and gets back on, coming back only as
    // the body is eased onto the ride's.
    const down = of(
      markers({ ...steering, riderCrash: { share: 1, side: 1, seconds: 0.8 } }),
      'rider',
    );
    expect(down.steer).toBeUndefined();
    const lifting = of(
      markers({ ...steering, riderCrash: { share: 0.25, side: 1, seconds: 2.05 } }),
      'rider',
    );
    expect(lifting.steer).toBeUndefined();
    const settling = (CRASH_SEATED_SECONDS + CRASH_SECONDS) / 2;
    const back = of(
      markers({ ...steering, riderCrash: { share: 0, side: 1, seconds: settling } }),
      'rider',
    );
    expect(back.steer).toBeCloseTo(turned * 0.5, 12);
    // Under reduced motion — no time — the roll's share alone, as before.
    const unmoving = of(markers({ ...steering, riderCrash: { share: 0.25, side: 1 } }), 'rider');
    expect(unmoving.steer).toBeCloseTo(turned * 0.75, 12);
  });

  it('#3022: holds the bicycle still under a rider getting back on: cranks parked, no stroke, until the body is back', () => {
    // On its wheels and the rider swinging a leg over: the roll is the ride's…
    const mounting = of(markers({ riderCrash: { share: 0, side: 1, seconds: 2.6 } }), 'rider');
    expect(Math.abs(mounting.lean)).toBeLessThan(1e-9);
    // …but the cranks are parked, outside pedal down, where the clip's feet find them, and the stroke stopped.
    expect(mounting.crankAngle).toBeCloseTo(Math.PI, 12);
    expect(mounting.pedalling).toBe(0);
    // Falling the other way, parked the other way.
    const left = of(markers({ riderCrash: { share: 0, side: -1, seconds: 2.6 } }), 'rider');
    expect(left.crankAngle).toBeCloseTo(0, 12);
    // The crash over, the ride's own crank and stroke.
    const riding = of(markers({}), 'rider');
    expect(riding.crankAngle).toBe(1);
    expect(riding.pedalling).toBe(1);
  });

  it('#3022: lets the cranks go over a dozen frames as the body is eased back, never half a turn in one — PR #4566', () => {
    // The ride's crank nearly half a turn from parked: the furthest it can have to go.
    const ridden = 0.2;
    const crankAt = (seconds: number): number => {
      const share = crashShare(seconds, false);
      const marker = of(
        markers({
          crankAngle: ridden,
          ...(share === undefined ? {} : { riderCrash: { share, side: 1, seconds } }),
        }),
        'rider',
      );
      return marker.crankAngle ?? Number.NaN;
    };
    // Parked while the leg goes over, and the ride's own once the crash is over.
    expect(crankAt(CRASH_SEATED_SECONDS)).toBeCloseTo(Math.PI, 12);
    expect(crankAt(CRASH_SECONDS)).toBe(ridden);
    let last = crankAt(CRASH_SEATED_SECONDS);
    let largest = 0;
    let between = 0;
    for (let frame = 1; CRASH_SEATED_SECONDS + frame / FPS < CRASH_SECONDS + 1 / FPS; frame += 1) {
      const now = crankAt(CRASH_SEATED_SECONDS + frame / FPS);
      largest = Math.max(largest, Math.abs(now - last));
      if (Math.abs(now - Math.PI) > 0.05 && Math.abs(now - ridden) > 0.05) between += 1;
      last = now;
    }
    // On `main` the cranks swung back over three frames of a real roll; by a
    // lean made from the held share they went 176° between two frames.
    expect(between).toBeGreaterThanOrEqual(6);
    expect(largest).toBeLessThan(0.5);
  });

  it('#3022: is the roll’s share through the fall and while lying, and the body’s while getting back on', () => {
    expect(crashHeldShare(undefined, 0.3)).toBe(0.3);
    expect(crashHeldShare(0.3, 0.44)).toBe(0.44);
    expect(crashHeldShare(CRASH_RISE_AT_SECONDS, 1)).toBe(1);
    expect(crashHeldShare(CRASH_LIFTED_SECONDS, 0)).toBe(1);
    expect(crashHeldShare((CRASH_SEATED_SECONDS + CRASH_SECONDS) / 2, 0)).toBeCloseTo(0.5, 12);
    expect(crashHeldShare(CRASH_SECONDS, 0)).toBe(0);
  });

  it('draws the ride as it was with no crash, or a crash at nought', () => {
    expect(markers({ riderCrash: { share: 0, side: 1 } })).toEqual(markers({}));
    expect(markers({ riderCrash: undefined })).toEqual(markers({}));
  });
});
