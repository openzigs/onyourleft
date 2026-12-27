// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * How often another rider changes body over a ride — #5003. Test support,
 * never shipped: a `-testing.ts`, which `check-wiring.mjs` §`isTestSupport`
 * reads by the suffix.
 *
 * A ride hands {@link BodyWatch.see} each frame `scene.ts` places, and the
 * watch splits it as `three-renderer.ts` does and counts, by who a rider is,
 * every time they are drawn in the other body than on the frame before.
 */

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  routeProfile,
  type RoutePoint,
  type RouteProfile,
} from '@onyourleft/domain';

import {
  cameraRig,
  dampedHeading,
  groupRidePose,
  horizontalSpread,
  turnedPose,
  type GroundHeading,
} from './camera';
import type { CameraPose, RiderMarker } from './port';
import { RiderDetail, type DetailSplit } from './rider-detail';
import { emptyRiderFadeLine, riderFadeLine, riderFaded } from './rider-fade';

/** The frame's shape the rides are watched through: 16 : 10. */
const ASPECT = 1.6;

/**
 * A level road that winds, `length` metres of it, never closing: its heading
 * swings 60° either way over 800 m, so its bends have a radius of about 120 m.
 * Arithmetic, and no real place.
 */
export function windingRoute(length: number): RouteProfile {
  const latitude = 51.5;
  const north = 111_320;
  const east = north * Math.cos((latitude * Math.PI) / 180);
  const points: RoutePoint[] = [];
  let x = 0;
  let z = 0;
  for (let along = 0; along <= length; along += 10) {
    points.push({
      position: geographicPosition(
        degreesLatitude(latitude + z / north),
        degreesLongitude(-0.12 + x / east),
      ),
      elevation: altitudeMetres(20),
    });
    const heading = (Math.PI / 3) * Math.sin((along / 800) * Math.PI * 2);
    x += 10 * Math.sin(heading);
    z += 10 * Math.cos(heading);
  }
  return routeProfile(points, { loop: false });
}

/** One change of body. */
export interface BodyChange {
  readonly who: NonNullable<RiderMarker['who']>;
  readonly seconds: number;
  /** How far from the rider, metres. */
  readonly metres: number;
  /** Whether any of them was in view as it happened, at a pop or half way through a dissolve. */
  readonly seen: boolean;
  /** The most of the rider that went from one body to the other in one frame, while in view: 0 to 1. */
  readonly inOneFrame: number;
}

/** How a frame's riders are split. */
export type Splitter = (...frame: Parameters<RiderDetail['split']>) => DetailSplit;

/** The rule before #5003, the control: the nearest two in the realistic body, sorted afresh on every frame. */
export const nearestTwo: Splitter = (markers) => {
  const own = markers.find((marker) => marker.kind === 'rider') as RiderMarker;
  const isOther = (marker: RiderMarker): boolean =>
    marker.kind === 'remote' || marker.racer === true;
  const far = (marker: RiderMarker): number =>
    Math.hypot(marker.x - own.x, marker.y - own.y, marker.z - own.z);
  const others = markers.filter(isOther).sort((a, b) => far(a) - far(b));
  return {
    realistic: [...markers.filter((marker) => !isOther(marker)), ...others.slice(0, 2)],
    stylised: others.slice(2),
    dissolving: { marker: undefined, standIn: 0 },
  };
};

/** @see BodyWatch.see */
export class BodyWatch {
  readonly changes: BodyChange[] = [];
  /** The most realistic bodies of other riders in one frame. */
  mostRealistic = 0;
  /** The most any rider in view went from one body to the other in one frame, 0 to 1. */
  mostInOneFrame = 0;
  /** How many frames had a rider in the realistic body whom nobody could see, and one in view without it. */
  wasted = 0;
  frames = 0;
  /** How many frames drew the nearest rider wholly in view as the stand-in. */
  nearestPlain = 0;
  readonly #split: Splitter;
  readonly #fade = emptyRiderFadeLine();
  #heading: GroundHeading | undefined;
  #at = 0;
  #before = new Map<NonNullable<RiderMarker['who']>, number>();

  constructor(split?: Splitter) {
    const detail = new RiderDetail();
    this.#split = split ?? ((...frame) => detail.split(...frame));
  }

  /**
   * One frame: its riders, and the undamped camera `sceneFrame` builds, which
   * is damped and stood back here as `GameView` does on a group ride.
   */
  see(markers: readonly RiderMarker[], camera: CameraPose, group: boolean): DetailSplit {
    const own = markers.find((marker) => marker.kind === 'rider') as RiderMarker;
    this.#heading = dampedHeading(this.#heading, camera, own.rideSeconds - this.#at, false);
    this.#at = own.rideSeconds;
    const pose = groupRidePose(turnedPose(camera, this.#heading), group ? 1 : 0);
    const rig = cameraRig(pose);
    const fade = riderFadeLine(pose, markers, this.#fade);
    const spread = horizontalSpread(ASPECT);
    const split = this.#split(markers, rig, spread, fade);
    const inFrame = (marker: RiderMarker): boolean => {
      const { x, z } = rig.eye;
      const length = Math.hypot(rig.target.x - x, rig.target.z - z);
      const alongX = (rig.target.x - x) / length;
      const alongZ = (rig.target.z - z) / length;
      const depth = (marker.x - x) * alongX + (marker.z - z) * alongZ;
      const across = Math.abs((marker.x - x) * alongZ - (marker.z - z) * alongX);
      return riderFaded(marker, fade) < 1 && depth > 0 && across < depth * spread;
    };
    const now = new Map<NonNullable<RiderMarker['who']>, number>();
    let realistic = 0;
    let unseen = 0;
    let nearest = Number.POSITIVE_INFINITY;
    let nearestIsPlain = false;
    let without = 0;
    for (const marker of markers) {
      if (marker.who === undefined) continue;
      // How much of them is drawn in the realistic body.
      const share = !split.realistic.includes(marker)
        ? 0
        : split.dissolving.marker === marker
          ? 1 - split.dissolving.standIn
          : 1;
      if (split.realistic.includes(marker)) realistic += 1;
      const seen = inFrame(marker);
      const metres = Math.hypot(marker.x - own.x, marker.z - own.z);
      if (seen && riderFaded(marker, fade) === 0 && metres < nearest) {
        nearest = metres;
        nearestIsPlain = share < 0.5;
      }
      if (seen && share === 0) without += 1;
      if (!seen && share === 1) unseen += 1;
      now.set(marker.who, share);
      const was = this.#before.get(marker.who);
      if (was === undefined) continue;
      if (seen) this.mostInOneFrame = Math.max(this.mostInOneFrame, Math.abs(share - was));
      if (share >= 0.5 !== was >= 0.5) {
        this.changes.push({
          who: marker.who,
          seconds: own.rideSeconds,
          metres,
          seen,
          inOneFrame: seen ? Math.abs(share - was) : 0,
        });
      }
    }
    if (unseen > 0 && without > 0) this.wasted += 1;
    this.mostRealistic = Math.max(this.mostRealistic, realistic);
    this.frames += 1;
    if (nearestIsPlain) this.nearestPlain += 1;
    this.#before = now;
    return split;
  }
}
