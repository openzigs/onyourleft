// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #5003 — each of the other riders keeps the body they are drawn in, and never
 * changes it in one frame while they can be seen. The rule is
 * `rider-detail.ts`; `rider-detail-rides.test.ts` rides it, and what the
 * renderer draws from it is held by `three-renderer.test.ts` §"#5003" and
 * `belts-before-ride.test.ts` §"#5003".
 */

import { describe, expect, it } from 'vitest';

import { cameraRig, horizontalSpread } from './camera';
import type { CameraPose, RiderMarker } from './port';
import { REALISTIC_REMOTE_RIDERS, REALISTIC_REMOTE_STYLISED_RIDERS } from './realistic-budget';
import {
  CLEARLY_NEARER,
  DISSOLVE_SECONDS,
  KEPT_FOR_SECONDS,
  realisticFade,
  RiderDetail,
  standInFade,
  type DetailSplit,
} from './rider-detail';
import { nearestTwo, type Splitter } from './rider-detail-testing';
import { emptyRiderFadeLine, riderFadeLine } from './rider-fade';

/** A camera on a straight north-going road, the rider at the origin. */
const POSE: CameraPose = {
  x: 0,
  y: 0,
  z: 0,
  headingX: 0,
  headingZ: 1,
  targetAheadMetres: 25,
  eyeRoadY: 0,
  targetRoadY: 0,
};
const SPREAD = horizontalSpread(1.6);

/** Frames a second of these rides: a step that adds up exactly. */
const FRAMES = 32;

/** Another rider's place: metres ahead of the rider, and to their side. */
type Place = readonly [ahead: number, aside?: number];

function marker(kind: RiderMarker['kind'], [z, x = 0]: Place, rideSeconds: number): RiderMarker {
  return {
    kind,
    x,
    y: 0,
    z,
    headingX: 0,
    headingZ: 1,
    lean: 0,
    bodyLean: 0,
    pedalling: 1,
    rideSeconds,
  };
}

/** What one frame drew: how much of each rider was in the realistic body, 0 to 1. */
type Drawn = Readonly<Record<string, number>>;

/** A ride of named riders, a frame at a time, drawn as the renderer hands them over. */
class Ride {
  seconds = 0;
  split: DetailSplit | undefined;
  readonly #splitter: Splitter;
  readonly #kind: 'remote' | 'bot';

  constructor(kind: 'remote' | 'bot' = 'bot', splitter?: Splitter) {
    const detail = new RiderDetail();
    this.#splitter = splitter ?? ((...frame) => detail.split(...frame));
    this.#kind = kind;
  }

  draw(places: Readonly<Record<string, Place>>): Drawn {
    const markers = [
      marker('rider', [0], this.seconds),
      ...Object.entries(places).map(([who, place]) => ({
        ...marker(this.#kind, place, this.seconds),
        who,
        racer: this.#kind === 'bot' ? (true as const) : undefined,
      })),
    ];
    const fade = riderFadeLine(POSE, markers, emptyRiderFadeLine());
    const split = this.#splitter(markers, cameraRig(POSE), SPREAD, fade);
    this.split = split;
    const drawn: Record<string, number> = {};
    for (const each of markers) {
      if (each.who === undefined) continue;
      const realistic = split.realistic.includes(each);
      const dissolving = split.dissolving.marker === each;
      // In the one list or the other, and in both only while they dissolve.
      expect(split.stylised.includes(each), String(each.who)).toBe(!realistic || dissolving);
      drawn[String(each.who)] = realistic ? (dissolving ? 1 - split.dissolving.standIn : 1) : 0;
    }
    return drawn;
  }

  /** Draws the frames of the next `seconds`, and answers with every one. */
  ride(
    seconds: number,
    places: (seconds: number) => Readonly<Record<string, Place>>,
  ): readonly Drawn[] {
    return Array.from({ length: Math.round(seconds * FRAMES) }, () => {
      this.seconds += 1 / FRAMES;
      return this.draw(places(this.seconds));
    });
  }
}

/** How many times anybody went from mostly one body to mostly the other. */
function changesIn(frames: readonly Drawn[]): number {
  let changes = 0;
  for (const [index, frame] of frames.entries()) {
    const before = frames[index - 1];
    if (before === undefined) continue;
    for (const [who, share] of Object.entries(frame)) {
      if (share >= 0.5 !== (before[who] ?? 0) >= 0.5) changes += 1;
    }
  }
  return changes;
}

const wearing = (drawn: Drawn | undefined): readonly string[] =>
  Object.entries(drawn ?? {})
    .filter(([, share]) => share === 1)
    .map(([who]) => who);

const inOrder = { a: [3], b: [6], c: [9], d: [12] } as const;

describe('who wears the realistic body is held from frame to frame — #5003', () => {
  it('leaves a close group in the bodies they started in while their order changes all the time, where the nearest two afresh change over a hundred times a minute', () => {
    // Four riders ahead, 1.2 m apart and never still: each swings 1.5 m along
    // the road, at a rate of its own.
    const jostling = (seconds: number): Readonly<Record<string, Place>> =>
      Object.fromEntries(
        ['a', 'b', 'c', 'd'].map((who, index) => [
          who,
          [5 + index * 1.2 + 1.5 * Math.sin(seconds * (3 + index) + index), (index % 3) - 1],
        ]),
      );
    const held = new Ride().ride(120, jostling);
    expect(changesIn(held)).toBe(0);
    expect(wearing(held.at(-1))).toHaveLength(REALISTIC_REMOTE_RIDERS);
    // The control: the rule before, over the same two minutes.
    expect(changesIn(new Ride('bot', nearestTwo).ride(120, jostling))).toBeGreaterThan(2 * 100);
  });

  it('gives a place up only to somebody nearer by the metres AND the share, for as long as it says without a break', () => {
    const start = inOrder;
    const placed = (metres: number) => ({ ...start, b: [20], c: [metres] }) as const;
    // By the share alone, and by the metres alone.
    const near = { a: [1.5], b: [4], c: [2.2], d: [12] } as const;
    const byShare = new Ride();
    byShare.draw({ ...start, a: [1.5], b: [2], c: [9] });
    expect(wearing(byShare.draw({ ...start, a: [1.5], b: [2], c: [9] }))).toEqual(['a', 'b']);
    expect(near.b[0] - near.c[0]).toBeLessThan(CLEARLY_NEARER.metres);
    expect(near.c[0]).toBeLessThan(near.b[0] * CLEARLY_NEARER.share);
    expect(wearing(byShare.ride(10, () => near).at(-1))).toEqual(['a', 'b']);
    const byMetres = new Ride();
    byMetres.draw(start);
    expect(20 - 13).toBeGreaterThan(CLEARLY_NEARER.metres);
    expect(13).toBeGreaterThan(20 * CLEARLY_NEARER.share);
    expect(wearing(byMetres.ride(10, () => ({ ...placed(13), d: [14] })).at(-1))).toEqual([
      'a',
      'b',
    ]);
    // By both, but never for long enough at once.
    const inBursts = new Ride();
    inBursts.draw(start);
    const bursts = inBursts.ride(40, (seconds) =>
      seconds % KEPT_FOR_SECONDS < 0.5 ? start : placed(9),
    );
    expect(changesIn(bursts)).toBe(0);
    // And by both without a break: the frame it says, and not one before.
    const steady = new Ride();
    steady.draw(start);
    const early = steady.ride(KEPT_FOR_SECONDS, () => placed(9));
    expect(early.every((frame) => frame['b'] === 1)).toBe(true);
    const late = steady.ride(DISSOLVE_SECONDS * 2 + 0.25, () => placed(9));
    expect(late[1]?.['b']).toBeLessThan(1);
    expect(wearing(late.at(-1))).toEqual(['a', 'c']);
  });

  it('dissolves a rider in view out of one body and then the next into it, never in one frame and never more than two realistic bodies', () => {
    const ride = new Ride();
    ride.draw(inOrder);
    const frames: Drawn[] = [];
    let mostRealistic = 0;
    for (let frame = 0; frame < 8 * FRAMES; frame += 1) {
      frames.push(...ride.ride(1 / FRAMES, () => ({ ...inOrder, b: [20] })));
      const others = (ride.split?.realistic.length ?? 0) - 1;
      mostRealistic = Math.max(mostRealistic, others);
    }
    expect(mostRealistic).toBe(REALISTIC_REMOTE_RIDERS);
    expect(wearing(frames.at(-1))).toEqual(['a', 'c']);
    // Each goes one way, by a little a frame.
    const step = 1 / FRAMES / DISSOLVE_SECONDS;
    for (const [index, frame] of frames.entries()) {
      const before = frames[index - 1];
      if (before === undefined) continue;
      const out = (before['b'] ?? 0) - (frame['b'] ?? 0);
      const into = (frame['c'] ?? 0) - (before['c'] ?? 0);
      expect(out).toBeGreaterThanOrEqual(0);
      expect(into).toBeGreaterThanOrEqual(0);
      expect(Math.max(out, into)).toBeLessThanOrEqual(step + 1e-9);
      // One at a time: nobody is taken in before the other is out.
      expect(Math.min(frame['b'] ?? 0, frame['c'] ?? 0)).toBe(0);
    }
    // And both were seen part way, so a frame in one step is not what passed.
    expect(frames.filter((frame) => (frame['b'] ?? 0) % 1 > 0).length).toBeGreaterThan(10);
    expect(frames.filter((frame) => (frame['c'] ?? 0) % 1 > 0).length).toBeGreaterThan(10);
  });

  it('prefers a rider ahead to a nearer one the camera does not show', () => {
    // On the wheel behind: nearer than anybody, and faded out entirely (#2596).
    const drawn = new Ride().draw({ behind: [-2.2], ...inOrder });
    expect(drawn).toEqual({ behind: 0, a: 1, b: 1, c: 0, d: 0 });
    // With nobody else to give it to, they wear it.
    expect(new Ride().draw({ behind: [-2.2], a: [3] })).toEqual({ behind: 1, a: 1 });
    // One who drops onto that wheel gives it up, out of sight and so at once.
    const ride = new Ride();
    ride.draw(inOrder);
    const dropped = ride.ride(8, () => ({ ...inOrder, a: [-2.2] }));
    expect(wearing(dropped.at(-1))).toEqual(['b', 'c']);
    expect(dropped.some((frame) => (frame['a'] ?? 0) % 1 > 0)).toBe(false);
    // And one half across the frame's edge keeps it: they are still seen.
    const edge = new Ride();
    edge.draw(inOrder);
    const across = (4.5 + 6) * SPREAD + 0.5;
    expect(wearing(edge.ride(8, () => ({ ...inOrder, b: [6, across] })).at(-1))).toEqual([
      'a',
      'b',
    ]);
    // Past it by a metre more they do not.
    expect(wearing(edge.ride(8, () => ({ ...inOrder, b: [6, across + 1] })).at(-1))).toEqual([
      'a',
      'c',
    ]);
  });

  it('finishes a change at once when its rider passes out of sight part way, and gives the place on', () => {
    const ride = new Ride();
    ride.draw(inOrder);
    const part = ride.ride(KEPT_FOR_SECONDS + DISSOLVE_SECONDS / 2, () => ({
      ...inOrder,
      b: [20],
    }));
    expect((part.at(-1)?.['b'] ?? 0) % 1).toBeGreaterThan(0);
    const [gone] = ride.ride(1 / FRAMES, () => ({ ...inOrder, b: [-2.2] }));
    expect(gone?.['b']).toBe(0);
    expect(ride.split?.dissolving.marker?.who).toBe('c');
  });

  it('gives a leaver’s place to somebody else at once, dissolving them in', () => {
    const ride = new Ride();
    ride.draw(inOrder);
    const { a, c, d } = inOrder;
    const frames = ride.ride(1, () => ({ a, c, d }));
    expect(frames[0]).toEqual({ a: 1, c: 0, d: 0 });
    expect(frames[1]?.['c']).toBeGreaterThan(0);
    expect(frames[1]?.['c']).toBeLessThan(0.2);
    expect(wearing(frames.at(-1))).toEqual(['a', 'c']);
  });

  it('runs on the ride’s clock: a held ride holds a dissolve, and one that starts again is dressed afresh', () => {
    const ride = new Ride('remote');
    ride.draw(inOrder);
    const moved = { ...inOrder, b: [20] } as const;
    const part = ride.ride(KEPT_FOR_SECONDS + DISSOLVE_SECONDS / 2, () => moved).at(-1);
    expect((part?.['b'] ?? 0) % 1).toBeGreaterThan(0);
    // The same clock again, as a paused ride draws it, and as a frame drawn twice is.
    for (let again = 0; again < 100; again += 1) expect(ride.draw(moved)).toEqual(part);
    // Another ride in the same view: the nearest two at once, no dissolve left over.
    ride.seconds = 0;
    expect(ride.draw(moved)).toEqual({ a: 1, b: 0, c: 1, d: 0 });
  });

  it('dresses a frame that does not say who anybody is by that frame alone', () => {
    const detail = new RiderDetail();
    const at = (z: number, rideSeconds: number): RiderMarker => ({
      ...marker('bot', [z], rideSeconds),
      racer: true,
    });
    const drawnAt = (rideSeconds: number, ...places: readonly number[]): readonly number[] =>
      detail
        .split([marker('rider', [0], rideSeconds), ...places.map((z) => at(z, rideSeconds))])
        .realistic.slice(1)
        .map((each) => each.z);
    expect(drawnAt(0, 9, 3, 6)).toEqual([3, 6]);
    expect(drawnAt(0.1, 4, 8, 5)).toEqual([4, 5]);
    expect(detail.split([marker('rider', [0], 0.2)]).dissolving.marker).toBeUndefined();
  });

  it('draws the nearest of a crowd and nobody farther, the one dissolving once more', () => {
    const most = REALISTIC_REMOTE_RIDERS + REALISTIC_REMOTE_STYLISED_RIDERS;
    const crowd: Record<string, Place> = Object.fromEntries(
      Array.from({ length: most + 10 }, (_, index) => [`r${String(index)}`, [5 + index]]),
    );
    // Beyond the crowd's nearest, in neither list; `draw` holds everybody else to one of them.
    const markers = [
      marker('rider', [0], 0),
      ...Object.entries(crowd).map(([who, place]) => ({ ...marker('remote', place, 0), who })),
    ];
    const split = new RiderDetail().split(markers);
    expect(split.realistic).toHaveLength(1 + REALISTIC_REMOTE_RIDERS);
    expect(split.stylised.map((each) => each.z)).toEqual(
      Array.from({ length: REALISTIC_REMOTE_STYLISED_RIDERS }, (_, index) => 7 + index),
    );
    const ride = new Ride('remote');
    const few = Object.fromEntries(Object.entries(crowd).slice(0, most));
    ride.draw(few);
    ride.ride(KEPT_FOR_SECONDS + 0.25, () => ({ ...few, r1: [60] }));
    expect(ride.split?.dissolving.marker?.who).toBe('r1');
    expect(ride.split?.stylised).toHaveLength(REALISTIC_REMOTE_STYLISED_RIDERS + 1);
  });

  it('lends the same lists on every frame, and leaves the frame’s own alone', () => {
    const detail = new RiderDetail();
    const markers = Object.freeze([
      marker('rider', [0], 0),
      { ...marker('remote', [9], 0), who: 1 },
      { ...marker('remote', [3], 0), who: 2 },
      { ...marker('remote', [6], 0), who: 3 },
    ]);
    const first = detail.split(markers);
    const { realistic, stylised, dissolving } = first;
    const second = detail.split(markers);
    expect(second).toBe(first);
    expect(second.realistic).toBe(realistic);
    expect(second.stylised).toBe(stylised);
    expect(second.dissolving).toBe(dissolving);
  });
});

describe('a rider part way between two bodies is drawn once in every pixel — #5003', () => {
  const who = marker('remote', [6], 0);

  /** Whether each belt's shader keeps a pixel of dither `hash` (`three-renderer.ts` §`riderFadeDiscard`). */
  const keeps = (fade: number, hash: number): boolean =>
    fade === 0 || !(hash < fade || (fade < 0 && hash >= -fade));
  const hashes = Array.from({ length: 1000 }, (_, index) => index / 1000);

  it('in the one body or the other, with or without the fade beside the camera', () => {
    for (const standIn of [0, 0.001, 0.25, 0.5, 0.999, 1]) {
      for (const faded of [0, 0.3, 0.7, 1]) {
        const dissolving = { marker: who, standIn };
        const realistic = realisticFade(faded, who, dissolving);
        const plain = standInFade(faded, who, dissolving);
        for (const hash of hashes) {
          const [one, other] = [keeps(realistic, hash), keeps(plain, hash)];
          expect(one && other, `${String(standIn)} ${String(faded)} ${String(hash)}`).toBe(false);
        }
        // As many of them as of a rider in one body: what the camera's fade leaves.
        const drawn = hashes.filter((hash) => keeps(realistic, hash) || keeps(plain, hash)).length;
        expect(Math.abs(drawn - (1 - faded) * 1000)).toBeLessThanOrEqual(1);
      }
    }
  });

  it('and nobody else is touched', () => {
    const dissolving = { marker: who, standIn: 0.5 };
    const another = marker('remote', [9], 0);
    for (const faded of [0, 0.3, 1]) {
      for (const fade of [realisticFade, standInFade]) {
        expect(fade(faded, another, dissolving)).toBe(faded);
        expect(fade(faded, who, undefined)).toBe(faded);
      }
    }
  });
});
