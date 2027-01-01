// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Delivery's belt in the pinned Chromium — #1814, resting on the owner's
 * ruling DL6b (epic #1803, ADR 0059 D-3). `delivery-harness.ts` says what
 * each page function draws.
 *
 * 1. **At most three calls, whatever the count**: a real view's frame
 *    carrying 1 and 20 of each piece costs the same number of calls more than
 *    the same frame with no round, read at WebGL's own draw entry points; the
 *    controls are that the belt drew 1 and 20 of each, and that a round with
 *    nothing in view adds nothing. The same for the belt alone in each world's
 *    materials, by three's own count.
 * 2. **A marker leaves its house**: a parcel thrown by `throw.ts` delivers to
 *    the first of two houses, and on the next frame the view's belt draws the
 *    second's marker and not the first's, read off its instances.
 * 3. **One instanced call, three shapes**: one obstacle of each kind,
 *    square-on, paints only where its own shape is, so the kinds sharing a
 *    call do not draw over each other.
 * 4. **The owner's photograph**: a real frame with a parcel, a marker and
 *    each obstacle, attached to the run.
 * 5. **An obstacle in the rider's own lane is not behind their back** (#2396):
 *    each kind standing in the lane the rider is steered into, from 60 m to
 *    2 m ahead, on the owner's 16 : 10 tablet and an upright phone; at three
 *    distances in four, of the whole approach and of its last 30 m, some of
 *    what it and its hazard marker draw stands clear above the rider's top.
 *    With no marker (`three-renderer.ts` §`obstacleHazardMarker`) every case
 *    is red: the obstacle sits on the helmet, then behind the rider.
 * 6. **The camera stays out of a parked car** (#2396): the rider back in the
 *    car's lane just past it, the camera 4.5 m behind still beside it, the
 *    eye where `delivery/camera-clear.ts` puts it; the car covers at most a
 *    fifth of the road under the rider. With the eye behind the rider, a
 *    flat block of the car's paint covers 65 % to 98 % of it.
 * 3a. **Every program the belt makes links** (PR #2548): in each world's
 *    materials, and in the realistic world's with a car of Kenney's parts,
 *    every program three made for the belt is read off WebGL for its link
 *    status and its vertex attribute slots, and the console carries no shader
 *    error. Kenney's car first made the realistic obstacles' program ask for
 *    17 of the 16 slots the pinned Chromium has, and while it failed to link
 *    every other case here stayed green: the calls were still made.
 * 7. **The owner's photographs** of #2396: a bin in the rider's lane, and a
 *    parked car being passed, before and after.
 *
 * 8. **A house marker is never under a HUD panel on the way to it** (#2513):
 *    the panels of the real ride stage with a round on (`ride.html?delivery=round`,
 *    the real `GameView` and HUD) at the owner's 1280×800 tablet, a 4:3
 *    tablet and an upright tablet; and where each marker's diamond lands on
 *    the frame (`delivery-harness.ts` §`markerOnScreen`) from 100 m to 20 m
 *    before its house, every 5 m, in every lane, for a doorstep near the road
 *    and one as deep as a target may be on each side. Its middle and its top
 *    must lie outside every panel. With #2453's 2.4 m post the diamond rose
 *    with its enlargement and stood behind the top-right panel from about
 *    100 m to 7 m out on the tablet, the owner's frames of 2026-11-12.
 *
 * ⚠️ An ordinary ride's village frame is `realistic-town.browser.spec.ts`',
 * which this change does not touch: no view builds the belt until a frame
 * carries a round.
 */

import { expect, test, type Page } from '@playwright/test';

import { CONTACT_SHADOW_DARKNESS } from '../src/game/contact-shadow';
import { DELIVERY_MOST_VERTEX_ATTRIBUTES } from '../src/game/realistic-budget';
import {
  DUSK_LAMP_GLOW,
  DUSK_TAIL_LAMP_GLOW,
  OVERCAST_SHADOW_SHARE,
  RAIN_ROAD_SHEEN,
  RAIN_SHADOW_SHARE,
} from '../src/game/weather-look';

import type { Box, StageItem } from './ride-harness';
import { OVERLAY_VIEWPORTS, describeItem, measure, openRide } from './ride-stage';

async function open(page: Page): Promise<void> {
  const response = await page.goto('/delivery.html');
  expect(
    response?.status(),
    'delivery.html did not load — is it named in vite.browser.config.ts build.rollupOptions.input?',
  ).toBe(200);
  await page.waitForFunction(() => window.__oylDelivery?.ready === true);
}

/** DL6b's "instanced so the raise stays small": the most calls the belt may add. */
const MOST_DELIVERY_CALLS = 3;

/**
 * #2396's approach: from `obstacles.ts` §`OBSTACLE_SIGHT_METRES`, where the
 * obstacle is spoken, to 2 m in front of the rider, every 2 m.
 */
const APPROACH: readonly number[] = Array.from({ length: 30 }, (_, index) => 60 - 2 * index);

/**
 * The last of the approach, metres: **30**, the stretch the rider steers in.
 * At `obstacles.ts` §`AVOIDABLE_FASTEST_METRES_PER_SECOND` it is 2.5 s, a
 * lane change (`lanes.ts` §`LANE_CHANGE_SECONDS`, 0.4 s) and a reaction.
 * Held on its own because the whole approach can pass while this fails: on
 * the tablet a bin with no marker stands clear of the rider from 60 m to
 * about 18 m, then is behind their back for the last 15 m, which is
 * three-quarters of the approach and none of the part that counts.
 */
const STEERING_WINDOW_METRES = 30;

/**
 * How far above the rider's top an obstacle's pixels must stand to count as
 * clear of the rider: **4 %** of the frame's height. #2396's own number:
 * nearer the helmet than that, a speck reads as part of the rider.
 */
const CLEAR_SHARE = 0.04;

/** The fewest such pixels that count as the obstacle being seen there. */
const CLEAR_PIXELS = 4;

/** #2396's "for most of the approach": three distances in four, of the whole and of its last 30 m. */
const MOST_OF_THE_APPROACH = 0.75;

/** The owner's tablet, 16 : 10, and a phone held upright. */
const IN_LANE_FRAMES = [
  { name: 'a 16 : 10 tablet', width: 1280, height: 800 },
  { name: 'an upright phone', width: 390, height: 844 },
] as const;

/**
 * #2396: where the camera's eye is, metres past a parked car's middle, while
 * the rider 4.5 m ahead is back in the car's lane and clear of it: from half
 * a metre behind the car's back (the near plane's reach) to its front, every
 * half metre. The car is 4.4 m long.
 */
const EYE_BESIDE_CAR: readonly number[] = Array.from(
  { length: 10 },
  (_, index) => -2.7 + 0.5 * index,
);

/**
 * The most of the road under the rider — the middle third of the frame's
 * bottom quarter — a car the camera is beside may cover: **a fifth**. #2396's
 * own number, from its measurement: with the eye moved off the car its side
 * reaches 10 % of that strip on the tablet and none on a phone; with the eye
 * behind the rider, inside the car, a flat block of its paint covers 65 % to
 * 98 %, the frame the owner saw.
 */
const MOST_CAR_IN_THE_BOTTOM = 0.2;

/** Each kind in the right-hand lane, the racing line's home, and a bin on the centre line. */
const IN_LANE_CASES = [
  { kind: 'bin', lane: 1.75 },
  { kind: 'trolley', lane: 1.75 },
  { kind: 'cone', lane: 1.75 },
  { kind: 'bin', lane: 0 },
] as const;

/**
 * #2513: how far before a house the marker is sampled, metres: from #2453's
 * sighting distance, 100 m, to the throw window's opening (`throw.ts`
 * §`THROW_WINDOW_BEFORE_METRES`, 20 m), every 5 m — the stretch in which the
 * rider looks for the house to throw to.
 */
const MARKER_LEADS: readonly number[] = Array.from({ length: 17 }, (_, index) => 100 - 5 * index);

/** #2513's tablets, the overlay viewports the owner's issue names: 1280×800, 1024×768 and 800×1280. */
const MARKER_VIEWPORTS = OVERLAY_VIEWPORTS.filter((viewport) =>
  [
    [1280, 800],
    [1024, 768],
    [800, 1280],
  ].some(([width, height]) => viewport.width === width && viewport.height === height),
);

/**
 * #2513: the tablets where no HUD panel is over the road ahead, so the marker
 * is held clear of every panel: the owner's 1280×800 and the upright 800×1280.
 * On a 4:3 tablet, 1024×768, the full HUD's secondary panel (y 8 to 370) is
 * over the far road and every house on it, out to about 45 m before a house,
 * at any marker height: there the marker is held clear of every other panel,
 * and #2514's game strip (PR #2536) is what takes that panel off the road.
 */
const ROAD_CLEAR = new Set(['1280×800', '800×1280']);

/** Whether a point on the screen, CSS pixels, lies inside a box. */
function within(box: Box, x: number, y: number): boolean {
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}

test.describe('Delivery’s belt — #1814', () => {
  test('adds the same calls to a real view’s frame for one of each piece as for twenty, and no more than three', async ({
    page,
  }) => {
    await open(page);
    const one = await page.evaluate(() => window.__oylDelivery?.viewCalls(1));
    const twenty = await page.evaluate(() => window.__oylDelivery?.viewCalls(20));
    console.log(`#1814 view calls: one ${JSON.stringify(one)}, twenty ${JSON.stringify(twenty)}`);
    // The controls: the belt drew what it was handed, and a round with nothing in view adds nothing.
    expect(one?.drawn).toEqual({ parcels: 1, markers: 1, obstacles: 1 });
    expect(twenty?.drawn).toEqual({ parcels: 20, markers: 20, obstacles: 20 });
    expect(one?.empty).toBe(one?.without);
    expect(twenty?.empty).toBe(twenty?.without);
    const added = (one?.with ?? 0) - (one?.without ?? 0);
    expect(added).toBeGreaterThan(0);
    expect(added).toBeLessThanOrEqual(MOST_DELIVERY_CALLS);
    expect((twenty?.with ?? 0) - (twenty?.without ?? 0)).toBe(added);
  });

  for (const world of ['stylised', 'realistic'] as const) {
    test(`draws in the same three calls for one of each and for twenty in the ${world} world’s materials`, async ({
      page,
    }) => {
      await open(page);
      const counted = await page.evaluate(
        (w) =>
          [1, 20].map((count) => {
            const harness = window.__oylDelivery;
            if (harness === undefined) throw new Error('no harness');
            return harness.probeCalls(w, count);
          }),
        world,
      );
      console.log(`#1814 ${world} belt calls: ${JSON.stringify(counted)}`);
      const [one, twenty] = counted;
      expect(one?.drawn).toEqual({ parcels: 1, markers: 1, obstacles: 1 });
      expect(twenty?.drawn).toEqual({ parcels: 20, markers: 20, obstacles: 20 });
      expect(one?.hidden).toBe(0);
      expect(twenty?.hidden).toBe(0);
      expect(one?.shown).toBe(MOST_DELIVERY_CALLS);
      expect(twenty?.shown).toBe(one?.shown);
    });

    for (const car of world === 'realistic' ? [false, true] : [false]) {
      test(`links every program it makes in the ${world} world’s materials${car ? ', a car of Kenney’s parts among its obstacles,' : ''} inside ${String(DELIVERY_MOST_VERTEX_ATTRIBUTES)} vertex attribute slots — PR #2548`, async ({
        page,
      }) => {
        const shaderErrors: string[] = [];
        page.on('console', (message) => {
          // Only three's shader and program reports: an unrelated console error is not a link failure.
          if (/WebGL(?:Program|Shader)|shader error|program info log/i.test(message.text())) {
            shaderErrors.push(message.text().slice(0, 400));
          }
        });
        await open(page);
        const read = await page.evaluate(([w, c]) => window.__oylDelivery?.programs(w, c), [
          world,
          car,
        ] as const);
        console.log(`#2548 ${world}${car ? ' with a car' : ''} programs: ${JSON.stringify(read)}`);
        if (read === undefined) throw new Error('no harness');
        // Not vacuous: the belt made programs, and the context has WebGL's 16 slots at least.
        expect(read.programs.length).toBeGreaterThan(0);
        expect(read.most).toBeGreaterThanOrEqual(16);
        for (const program of read.programs) {
          expect(program.linked, `${program.name} linked`).toBe(true);
          expect(program.slots, `${program.name} slots`).toBeGreaterThan(0);
          expect(program.slots, `${program.name} slots`).toBeLessThanOrEqual(
            DELIVERY_MOST_VERTEX_ATTRIBUTES,
          );
        }
        expect(shaderErrors).toEqual([]);
      });
    }

    test(`draws each obstacle kind’s own shape only, in one instanced call, in the ${world} world’s materials`, async ({
      page,
    }) => {
      await open(page);
      const read = await page.evaluate((w) => window.__oylDelivery?.kinds(w), world);
      console.log(`#1814 ${world} kinds: ${JSON.stringify(read)}`);
      // Points: in the bin above the cone's tip; low in the middle; on the trolley's upright.
      expect(read?.bin).toEqual([true, true, true]);
      expect(read?.trolley).toEqual([false, false, true]);
      expect(read?.cone).toEqual([false, true, false]);
      // #2362: a parked car's body, and the road under it between its wheels.
      expect(read?.['parked-car']).toEqual([true, false, true]);
    });

    test(`#2506: draws a car pulling out as a parked car's body with a hazard marker over it, and no marker over a parked car, in the ${world} world’s materials`, async ({
      page,
    }) => {
      await open(page);
      const read = await page.evaluate((w) => window.__oylDelivery?.pullingOut(w), world);
      console.log(`#2506 ${world} car pulling out: ${JSON.stringify(read)}`);
      expect(read?.body).toEqual([true, false, true]);
      // #4556: and a slow car ahead as the car pulling out is.
      expect(read?.slow).toEqual(read?.body);
      expect(read?.marker).toEqual({
        'parked-car': false,
        'car-pulling-out': true,
        'slow-car': true,
      });
    });
  }

  test('draws a level’s rain in one call, and none under prefers-reduced-motion — #2366', async ({
    page,
  }) => {
    await open(page);
    const moving = await page.evaluate(() => window.__oylDelivery?.rainCalls());
    console.log(`#2366 rain calls: ${JSON.stringify(moving)}`);
    // The rain is drawn, in one call and no more.
    expect(moving?.rainShown).toBe(true);
    expect((moving?.rain ?? 0) - (moving?.clear ?? 0)).toBe(1);
    // Reduced motion: no falling rain, and no call for it.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const still = await page.evaluate(() => window.__oylDelivery?.rainCalls());
    console.log(`#2366 rain calls, reduced motion: ${JSON.stringify(still)}`);
    expect(still?.rainShown).toBe(false);
    expect(still?.rain).toBe(still?.clear);
  });

  test('draws a level’s dusk darker and warmer than clear daylight, and its rain greyer, read back from a real frame — #2508', async ({
    page,
  }) => {
    await open(page);
    const read = await page.evaluate(() => window.__oylDelivery?.weatherLook());
    console.log(`#2508 weather look: ${JSON.stringify(read)}`);
    const clear = read?.clear;
    const dusk = read?.dusk;
    const rain = read?.rain;
    expect(clear).toBeDefined();
    // Dusk: well under three-quarters of clear daylight's luma, and warmer —
    // more red against its blue than the day has.
    expect(dusk?.luma ?? Infinity).toBeLessThan((clear?.luma ?? 0) * 0.75);
    expect((dusk?.red ?? 0) / (dusk?.blue ?? 1)).toBeGreaterThan(
      ((clear?.red ?? 0) / (clear?.blue ?? 1)) * 1.1,
    );
    // Rain: darker than clear, and greyer — its channels closer together.
    const spread = (look: typeof clear): number =>
      Math.max(look?.red ?? 0, look?.green ?? 0, look?.blue ?? 0) -
      Math.min(look?.red ?? 0, look?.green ?? 0, look?.blue ?? 0);
    expect(rain?.luma ?? Infinity).toBeLessThan(clear?.luma ?? 0);
    expect(spread(rain)).toBeLessThan(spread(clear));
  });

  test('shades the scenery at dusk as the ground, lights the rain with the scene, and lays none by the camera, read back from real frames — PR #2522', async ({
    page,
  }) => {
    await open(page);
    const back = await page.evaluate(() => window.__oylDelivery?.weatherReadback());
    console.log(`PR #2522 weather readback: ${JSON.stringify(back)}`);
    const clear = back?.clear;
    const dusk = back?.dusk;
    const rain = back?.rain;
    const both = back?.['rain-dusk'];
    if (clear === undefined || dusk === undefined || rain === undefined || both === undefined) {
      throw new Error('a weather drew no frame to read back');
    }
    // Clear daylight: the scenery is its own colour.
    expect(clear.sceneryShade).toEqual([1, 1, 1]);
    // Dusk: each channel of the scenery goes down within 5 % of the ground's own darkening.
    for (const channel of [0, 1, 2] as const) {
      const ground = dusk.ground[channel] / clear.ground[channel];
      expect(Math.abs(dusk.sceneryShade[channel] / ground - 1)).toBeLessThan(0.05);
      expect(Math.abs(both.sceneryShade[channel] / ground - 1)).toBeLessThan(0.05);
    }
    // The rain: lit by the scene, greyer in daytime rain than its paint, dimmer and warm at dusk.
    const paint = [0xb4, 0xc4, 0xd2].map((channel) => {
      const c = channel / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    const luma = (colour: readonly number[] | undefined): number =>
      0.2126 * (colour?.[0] ?? Infinity) +
      0.7152 * (colour?.[1] ?? Infinity) +
      0.0722 * (colour?.[2] ?? Infinity);
    expect(luma(rain.rainColour)).toBeLessThan(luma(paint) * 0.8);
    expect(luma(both.rainColour)).toBeLessThan(luma(rain.rainColour) * 0.75);
    const warmth = (colour: readonly number[] | undefined): number =>
      (colour?.[0] ?? 0) / (colour?.[2] ?? Infinity);
    expect(warmth(both.rainColour)).toBeGreaterThan(warmth(rain.rainColour) * 1.2);
    // No streak stands nearer the camera than 2.5 m.
    for (const frame of [rain, both]) {
      expect(frame.rainClearance ?? 0).toBeGreaterThanOrEqual(2.5);
    }
    // #3408: the lamps' lanterns and the rear lights, lit at dusk and at a
    // rainy dusk by the frame itself, and in clear daylight and rain not at all.
    for (const frame of [clear, rain]) {
      expect(frame.lampGlow).toEqual([0, 0, 0]);
      expect(frame.tailLampGlow).toEqual([0, 0, 0]);
    }
    for (const frame of [dusk, both]) {
      expect(frame.lampGlow).toEqual([...DUSK_LAMP_GLOW]);
      expect(frame.tailLampGlow).toEqual([...DUSK_TAIL_LAMP_GLOW]);
    }
  });

  test('draws an ordinary ride in each of its four looks for the clear day’s calls and triangles but rain’s one call, keeps its haze, and draws a ride with no look as today — #3281, PR #3409', async ({
    page,
  }) => {
    await open(page);
    const read = await page.evaluate(() => window.__oylDelivery?.rideLooks());
    console.log(`#3281 ride looks: ${JSON.stringify(read)}`);
    if (read === undefined) throw new Error('#3281: the harness read no ride looks');
    const { none, clear, overcast, rain, dusk, deliveryRain } = read;
    // A ride with no look, and a clear day, are today's frame: the same
    // calls, triangles and every colour the view was drawn with.
    expect(clear).toEqual(none);
    expect(none.calls).toBeGreaterThan(0);
    expect(none.triangles).toBeGreaterThan(0);
    for (const look of [overcast, dusk]) {
      // No draw call and no triangle: a re-lighting, never more drawn.
      expect(look.calls).toBe(clear.calls);
      expect(look.triangles).toBe(clear.triangles);
      expect(look.rainShown).toBe(false);
    }
    // PR #3409: the rain falls, as the belt's ONE rain call — exactly what
    // an empty round's rain costs, the control — and nothing else is added.
    expect(rain.rainShown).toBe(true);
    expect(deliveryRain.rainShown).toBe(true);
    expect(rain.calls).toBe(clear.calls + 1);
    expect(rain.calls).toBe(deliveryRain.calls);
    expect(rain.triangles).toBe(deliveryRain.triangles);
    expect(rain.triangles).toBeGreaterThan(clear.triangles);
    // No streak stands nearer the camera than 2.5 m (PR #2522's ruling).
    expect(rain.readback?.rainClearance ?? 0).toBeGreaterThanOrEqual(2.5);
    for (const look of [overcast, rain, dusk]) {
      // Fairness: no look thins how far ahead the road is seen.
      expect(look.readback?.fogDensity).toBe(clear.readback?.fogDensity);
      // And the look was drawn: the sky is not the clear day's.
      expect(look.readback?.skyColour).not.toBe(clear.readback?.skyColour);
    }
    // The control: a Delivery round's rain does thicken the haze, and the readback sees it.
    expect(deliveryRain.readback?.fogDensity ?? 0).toBeGreaterThan(
      (clear.readback?.fogDensity ?? Infinity) * 1.5,
    );
    // Rain darkens the road as wet, with the sky's sheen on it; an overcast leaves it dry.
    expect(overcast.readback?.roadTint).toEqual(clear.readback?.roadTint);
    expect(rain.readback?.roadTint[0] ?? 1).toBeLessThan(clear.readback?.roadTint[0] ?? 0);
    expect(rain.readback?.roadSheen).toBe(RAIN_ROAD_SHEEN);
    for (const look of [none, clear, overcast, dusk]) expect(look.readback?.roadSheen).toBe(0);
    // PR #3409: under cloud the rider's shadow is lighter — the shadow map's
    // catcher on this rung and the blob a lower rung draws — and the clear
    // day's and the approved dusk's are as they were.
    for (const look of [none, clear, dusk]) {
      expect(look.readback?.mapShadow).toBeCloseTo(CONTACT_SHADOW_DARKNESS, 6);
      expect(look.readback?.blobShadow).toBe(1);
    }
    expect(overcast.readback?.mapShadow).toBeCloseTo(
      CONTACT_SHADOW_DARKNESS * OVERCAST_SHADOW_SHARE,
      6,
    );
    expect(overcast.readback?.blobShadow).toBeCloseTo(OVERCAST_SHADOW_SHARE, 6);
    expect(rain.readback?.mapShadow).toBeCloseTo(CONTACT_SHADOW_DARKNESS * RAIN_SHADOW_SHARE, 6);
    expect(rain.readback?.blobShadow).toBeCloseTo(RAIN_SHADOW_SHARE, 6);
    // The stylised world has no realistic road and no silhouettes.
    expect(rain.readback?.realisticRoad).toBeUndefined();
    expect(rain.readback?.silhouetteShadow).toBeUndefined();
    expect(rain.readback?.skyShare).toBeUndefined();
    expect(rain.readback?.sceneryShadow).toBeUndefined();
    // Dusk shades the scenery as the ground; the others do not.
    expect(dusk.readback?.sceneryShade[0] ?? 1).toBeLessThan(1);
    expect(overcast.readback?.sceneryShade).toEqual([1, 1, 1]);
  });

  for (const look of ['clear', 'overcast', 'rain', 'dusk'] as const) {
    test(`photographs an ordinary ride in ${look} on the tablet for the owner — #3281`, async ({
      page,
    }, testInfo) => {
      await open(page);
      await page.evaluate((l) => window.__oylDelivery?.rideLookShowcase(l), look);
      const shot = await page.locator(`#ride-look-${look}`).screenshot();
      await testInfo.attach(`ride-look-${look}`, { body: shot, contentType: 'image/png' });
      expect(shot.subarray(1, 4).toString('ascii')).toBe('PNG');
      expect(shot.byteLength).toBeGreaterThan(5000);
    });
  }

  for (const weather of ['clear', 'dusk', 'rain', 'rain-dusk'] as const) {
    test(`photographs a level in ${weather} on the tablet for the owner — #2508`, async ({
      page,
    }, testInfo) => {
      await open(page);
      await page.evaluate((w) => window.__oylDelivery?.weatherShowcase(w), weather);
      const shot = await page.locator(`#delivery-weather-${weather}`).screenshot();
      await testInfo.attach(`delivery-weather-${weather}`, {
        body: shot,
        contentType: 'image/png',
      });
      expect(shot.subarray(1, 4).toString('ascii')).toBe('PNG');
      expect(shot.byteLength).toBeGreaterThan(5000);
    });
  }

  test('takes a marker off its house on the frame after a parcel is delivered there, read from what the view drew', async ({
    page,
  }) => {
    await open(page);
    const reading = await page.evaluate(() => window.__oylDelivery?.markerLeaves());
    console.log(`#1814 marker: ${JSON.stringify(reading)}`);
    expect(reading?.delivered).toBe(true);
    expect(reading?.before).toEqual({ markers: 2, first: true, second: true });
    expect(reading?.after).toEqual({ markers: 1, first: false, second: true });
  });

  test('photographs a mailbox from where its throw window opens, on the tablet, for the owner — #2507', async ({
    page,
  }, testInfo) => {
    await open(page);
    await page.evaluate(() => window.__oylDelivery?.mailboxShowcase());
    const shot = await page.locator('#delivery-mailbox').screenshot();
    await testInfo.attach('delivery-mailbox', { body: shot, contentType: 'image/png' });
    expect(shot.subarray(1, 4).toString('ascii')).toBe('PNG');
    expect(shot.byteLength).toBeGreaterThan(5000);
  });

  test('photographs a parked car and a car about to pull out for the owner — #2506', async ({
    page,
  }, testInfo) => {
    await open(page);
    await page.evaluate(() => window.__oylDelivery?.pullingOutShowcase());
    const shot = await page.locator('#delivery-pulling-out').screenshot();
    await testInfo.attach('delivery-pulling-out', { body: shot, contentType: 'image/png' });
    expect(shot.subarray(1, 4).toString('ascii')).toBe('PNG');
    expect(shot.byteLength).toBeGreaterThan(5000);
  });

  test('draws two parked cars in two paints, read off the screen — #2395', async ({ page }) => {
    await open(page);
    const read = await page.evaluate(() => window.__oylDelivery?.carPaints());
    expect(read).toHaveLength(2);
    const [first, second] = read ?? [];
    // Each on the car's body, not the background's magenta.
    for (const each of [first, second]) expect(each).not.toEqual([0xff, 0x00, 0xff]);
    // And not one paint for both: the instances' own colours reach the screen.
    const apart = [0, 1, 2].reduce(
      (sum, channel) => sum + Math.abs((first?.[channel] ?? 0) - (second?.[channel] ?? 0)),
      0,
    );
    expect(apart).toBeGreaterThan(30);
  });

  test('photographs the parked cars for the owner — #2362, round 5', async ({ page }, testInfo) => {
    await open(page);
    await page.evaluate(() => window.__oylDelivery?.carsShowcase());
    const shot = await page.locator('#delivery-cars').screenshot();
    await testInfo.attach('delivery-cars', { body: shot, contentType: 'image/png' });
    expect(shot.subarray(1, 4).toString('ascii')).toBe('PNG');
    expect(shot.byteLength).toBeGreaterThan(5000);
  });
  for (const { name, width, height } of IN_LANE_FRAMES) {
    for (const { kind, lane } of IN_LANE_CASES) {
      test(`#2396: a ${kind} standing in the rider’s own lane (${String(lane)} m) is clear of the rider for most of its approach, on ${name}`, async ({
        page,
      }) => {
        await open(page);
        const reading = await page.evaluate(
          (asked) =>
            window.__oylDelivery?.inLane(
              asked.kind,
              asked.lane,
              asked.aheads,
              asked.clearShare,
              asked.width,
              asked.height,
            ),
          { kind, lane, aheads: APPROACH, clearShare: CLEAR_SHARE, width, height },
        );
        if (reading === undefined) throw new Error('no harness');
        const isClear = (sample: { readonly clear: number }): boolean =>
          sample.clear >= CLEAR_PIXELS;
        const clear = reading.samples.filter(isClear);
        const steering = reading.samples.filter((sample) => sample.ahead <= STEERING_WINDOW_METRES);
        console.log(
          `#2396 ${kind} in lane ${String(lane)} on ${name}: rider's top ${(100 * reading.riderTop).toFixed(1)} %, ` +
            `clear at ${String(clear.length)} of ${String(reading.samples.length)}: ` +
            reading.samples
              .map(
                (sample) =>
                  `${String(sample.ahead)} m ${String(sample.clear)}/${String(sample.drawn)}`,
              )
              .join(', '),
        );
        // The control: the obstacle is drawn, ahead of the rider, at every distance.
        for (const sample of reading.samples) {
          expect(sample.drawn, `drawn ${String(sample.ahead)} m ahead`).toBeGreaterThan(0);
        }
        expect(clear.length / reading.samples.length, 'the whole approach').toBeGreaterThanOrEqual(
          MOST_OF_THE_APPROACH,
        );
        expect(
          steering.filter(isClear).length / steering.length,
          `the last ${String(STEERING_WINDOW_METRES)} m`,
        ).toBeGreaterThanOrEqual(MOST_OF_THE_APPROACH);
      });
    }
  }

  for (const { name, width, height } of IN_LANE_FRAMES) {
    test(`#2396: the camera stays out of a parked car the rider has just passed, on ${name}`, async ({
      page,
    }) => {
      await open(page);
      const samples = await page.evaluate(
        (asked) => window.__oylDelivery?.pastParkedCar(asked.eyes, asked.width, asked.height),
        { eyes: EYE_BESIDE_CAR, width, height },
      );
      if (samples === undefined) throw new Error('no harness');
      console.log(
        `#2396 past a parked car on ${name}: ` +
          samples
            .map(
              (sample) =>
                `eye ${sample.eyeAhead.toFixed(1)} m at ${sample.eyeLateral.toFixed(2)} m, ` +
                `${(100 * sample.underRiderCovered).toFixed(1)} %`,
            )
            .join('; '),
      );
      expect(samples).toHaveLength(EYE_BESIDE_CAR.length);
      for (const sample of samples) {
        expect(sample.underRiderCovered, `eye ${String(sample.eyeAhead)} m`).toBeLessThanOrEqual(
          MOST_CAR_IN_THE_BOTTOM,
        );
      }
    });
  }

  test('photographs a Delivery frame for the owner', async ({ page }, testInfo) => {
    await open(page);
    await page.evaluate(() => window.__oylDelivery?.showcase());
    const shot = await page.locator('#delivery-showcase').screenshot();
    await testInfo.attach('delivery-showcase', { body: shot, contentType: 'image/png' });
    // A PNG, and not a flat fill: a one-colour frame compresses to a few hundred bytes.
    expect(shot.subarray(1, 4).toString('ascii')).toBe('PNG');
    expect(shot.byteLength).toBeGreaterThan(5000);
  });

  for (const ahead of [25, 8]) {
    test(`#2396: photographs a bin ${String(ahead)} m ahead in the rider’s own lane for the owner`, async ({
      page,
    }, testInfo) => {
      await open(page);
      await page.evaluate((at) => window.__oylDelivery?.inLaneShowcase(at), ahead);
      const shot = await page.locator('#delivery-in-lane').screenshot();
      await testInfo.attach(`delivery-in-lane-${String(ahead)}m`, {
        body: shot,
        contentType: 'image/png',
      });
      expect(shot.subarray(1, 4).toString('ascii')).toBe('PNG');
      expect(shot.byteLength).toBeGreaterThan(5000);
    });
  }

  for (const behind of [true, false]) {
    const when = behind ? 'before' : 'after';
    test(`#2396: photographs a parked car being passed for the owner, the camera as it was ${when} the fix`, async ({
      page,
    }, testInfo) => {
      await open(page);
      await page.evaluate((b) => window.__oylDelivery?.pastCarShowcase(-1.2, b), behind);
      const shot = await page.locator('#delivery-past-car').screenshot();
      await testInfo.attach(`delivery-past-car-${when}`, { body: shot, contentType: 'image/png' });
      expect(shot.subarray(1, 4).toString('ascii')).toBe('PNG');
      expect(shot.byteLength).toBeGreaterThan(5000);
    });
  }
});

test.describe('a house marker on the way to its house — #2513', () => {
  test('finds the three tablets it is held at', () => {
    expect(MARKER_VIEWPORTS.map((each) => [each.width, each.height])).toEqual([
      [1280, 800],
      [1024, 768],
      [800, 1280],
    ]);
  });

  for (const viewport of MARKER_VIEWPORTS) {
    test(`stands outside every HUD panel from 100 m to 20 m before its house — ${viewport.name}`, async ({
      page,
    }) => {
      // The real stage with a round on: the HUD's panels as the rider has them. And
      // the same stage on a loop, whose lap table a level's round draws too (the
      // owner's frames of 2026-11-12): every panel of either is held.
      const panels: StageItem[] = [];
      let world: Box | undefined;
      for (const query of ['?delivery=round', '?lap=riding']) {
        await openRide(page, viewport, query);
        const stage = await measure(page);
        world ??= stage.world;
        panels.push(
          ...stage.panels
            .filter((each) => each.box.width > 0 && each.box.height > 0)
            .map((each) => ({ ...each, name: `${each.name} (${query})` })),
        );
      }
      if (world === undefined) throw new Error('the ride stage has no world');
      // Then where each marker lands on a frame of the world's own shape.
      await open(page);
      const samples = await page.evaluate(
        ([aspect, leads]) => window.__oylDelivery?.markerOnScreen(aspect, leads) ?? [],
        [world.width / world.height, MARKER_LEADS] as const,
      );
      // Not vacuous: four markers on every frame, every one of them in front of the eye,
      // and each house's foot on the screen at 100 m, where it is first looked for.
      expect(samples).toHaveLength(3 * MARKER_LEADS.length * 4);
      expect(panels.length).toBeGreaterThanOrEqual(3);
      const at = (point: { readonly left: number; readonly top: number }) => ({
        x: world.left + point.left * world.width,
        y: world.top + point.top * world.height,
      });
      // A panel over a house's doorstep, on the ground, 100 m out is over the road
      // ahead and every house on it, whatever a marker's height: the HUD's layout
      // (#2514), not the marker's. Named, and held to none on ROAD_CLEAR's tablets.
      const overTheRoad = panels.filter((panel) =>
        samples.some((each) => {
          if (each.lead !== MARKER_LEADS[0] || each.foot === undefined) return false;
          const foot = at(each.foot);
          return within(panel.box, foot.x, foot.y);
        }),
      );
      const held = panels.filter((panel) => !overTheRoad.includes(panel));
      const under: string[] = [];
      const overTheStep: string[] = [];
      for (const each of samples) {
        const where = `${each.house}, ${String(each.lead)} m before it, lane ${String(each.lane)}`;
        const foot = each.foot === undefined ? undefined : at(each.foot);
        for (const [part, point] of [
          ['middle', each.middle],
          ['top', each.top],
        ] as const) {
          expect(point, `${where}: its ${part}`).toBeDefined();
          if (point === undefined) continue;
          const { x, y } = at(point);
          for (const panel of held.filter((one) => within(one.box, x, y))) {
            // And a panel over the whole of this marker's column, from its step on
            // the ground up to the diamond, is over the house there: no lower
            // marker would come out from under it.
            if (foot !== undefined && within(panel.box, x, foot.y)) {
              overTheStep.push(`${where}: its step is under ${panel.name}`);
              continue;
            }
            under.push(
              `${where}: its diamond's ${part} at ${x.toFixed(0)},${y.toFixed(0)} is under ${panel.name}`,
            );
          }
        }
        if (each.lead === MARKER_LEADS[0]) {
          // Not vacuous: at 100 m every house's step is in front of the eye and on the screen.
          expect(each.foot, `${where}: its step`).toBeDefined();
          expect(each.foot?.left, `${where}: its step on the screen`).toBeGreaterThan(0);
          expect(each.foot?.left, `${where}: its step on the screen`).toBeLessThan(1);
        }
      }
      console.log(
        `#2513 ${viewport.name}: panels ${panels.map(describeItem).join('; ')}; ` +
          `over the road ahead: ${overTheRoad.map((each) => each.name).join('; ') || 'none'}; ` +
          `${String(samples.length)} markers sampled, ${String(under.length)} points under a panel` +
          (under.length === 0 ? '' : `, the first: ${under[0] ?? ''}`) +
          `; ${String(overTheStep.length)} with the house's own step under a panel` +
          (overTheStep.length === 0 ? '' : `, the first: ${overTheStep[0] ?? ''}`),
      );
      expect(under).toEqual([]);
      if (ROAD_CLEAR.has(`${String(viewport.width)}×${String(viewport.height)}`)) {
        // On the owner's tablets no panel is over the road or a step, so every panel is held.
        expect(overTheRoad.map((each) => each.name)).toEqual([]);
        expect(overTheStep).toEqual([]);
      }
    });
  }
});
