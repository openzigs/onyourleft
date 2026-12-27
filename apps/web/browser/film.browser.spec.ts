// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A film frame is the canvas's own picture, averaged as light — #4937, in the
 * pinned Chromium. `film-harness.ts`'s header says what is drawn, and what
 * this does not prove.
 */

import { expect, test } from '@playwright/test';

test('a film frame is the canvas’s picture, sixteen bits deep, averaged as light — #4937', async ({
  page,
}) => {
  const response = await page.goto('/film.html');
  expect(response?.status(), 'film.html did not load').toBe(200);
  await page.waitForFunction(() => window.__oylFilm !== undefined);
  const published = await page.evaluate(() => window.__oylFilm);
  expect(published?.errors, 'the film harness reported an error').toEqual([]);
  const film = published?.measurement;
  if (film === undefined) throw new Error('the film harness published no measurement');
  console.log(`#4937: ${JSON.stringify(film)}`);

  expect(film.bytes).toBe(film.expectedBytes);
  expect(film.readEarly, 'a frame was read with a draw of it still to come').toBe(false);

  // The right way up and the same brightness, band by band from the sky down.
  const bands = film.canvasBands;
  for (const [index, level] of film.filmBands.entries()) {
    expect(Math.abs(level - (bands[index] as number)), `band ${String(index)}`).toBeLessThan(0.02);
  }
  // Non-vacuity: upside down, the bands would be told apart.
  expect(Math.abs((bands[0] as number) - (bands.at(-1) as number))).toBeGreaterThan(0.06);

  // More than the canvas's 256 levels.
  expect(film.between).toBeGreaterThan(film.bytes / 2 / 10);

  // Averaged as light; and there was movement to average, so the encoded
  // numbers, which would be nothing had they been averaged instead, are not.
  expect(film.moved).toBeGreaterThan(0.001);
  expect(film.light.mean).toBeLessThan(0.0002);
  expect(film.light.encoded).toBeGreaterThan(film.light.mean * 5);

  // A wide lens blurs what is not at its focus.
  expect(film.blurred).toBeLessThan(film.sharp * 0.8);

  // A film camera is placed to see the riders, so none fades for it; on the
  // ride's own frame, the control, the one between is all but gone.
  const [filmed, ridden] = film.riderBetween;
  expect(filmed).toBeGreaterThan(0.02);
  expect(ridden).toBeLessThan(filmed / 2);
  // #4951: nor does their shadow: not one pixel is another for telling them to.
  expect(film.faded.film, 'riders told to fade, on a film frame').toBe(0);
  expect(film.faded.ridden, 'the same on the ride’s own frame').toBeGreaterThan(0.005);

  // A film camera inside a tree is counted, which is what stops the render
  // (`render-film.ts` §`filmProblem`); the same tree 30 m off is not.
  expect(film.cut.clear, 'a clear film frame').toBe(0);
  expect(film.cut.inTree, 'a film camera inside a tree').toBe(1);
  expect(film.cut.ridden, 'a frame no film camera drew').toBeUndefined();
  // #4951: by the film's own lens, not the ride's.
  expect(film.cut.besideWide, 'a post inside a wide lens’s near plane').toBe(1);
  expect(film.cut.besideLong, 'the same post, outside a long one’s').toBe(0);
});

test('a film shot’s golden sun shades the road on its far side, under a sky that is warm at it and blue across from it — #4962', async ({
  page,
}) => {
  await page.goto('/film.html?sun');
  await page.waitForFunction(() => window.__oylFilm !== undefined);
  const published = await page.evaluate(() => window.__oylFilm);
  expect(published?.errors, 'the film harness reported an error').toEqual([]);
  const sun = published?.sun;
  if (sun === undefined) throw new Error('the film harness published no measurement');
  console.log(`#4962: ${JSON.stringify(sun)}`);
  expect(sun.world).toBe('realistic');
  // A program that does not link draws nothing, and says so here alone.
  expect(sun.trees).toBe(1);
  expect(sun.glErrors).toBe(0);

  // The rider's shade lies away from the sun, whichever side it is on.
  expect(sun.sunOnLeft.right).toBeLessThan(sun.sunOnRight.right - 3);
  expect(sun.sunOnRight.left).toBeLessThan(sun.sunOnLeft.left - 3);
  // And it is a rider's, not the whole of the road beyond them.
  expect(sun.sunOnLeft.right).toBeGreaterThan(0.8 * sun.sunOnRight.right);
  expect(sun.sunOnRight.left).toBeGreaterThan(0.8 * sun.sunOnLeft.left);
  // In the golden light's own brightness, 68 to 69: in the ride's it is 46 on both sides.
  for (const lit of [sun.sunOnLeft.left, sun.sunOnRight.right]) {
    expect(lit).toBeGreaterThan(60);
    expect(lit).toBeLessThan(78);
  }

  expect(sun.skyWarmth.toward).toBeGreaterThan(1.05);
  expect(sun.skyWarmth.away).toBeLessThan(0.95);
  expect(sun.clipped, 'the share of the picture with nothing left to grade').toBeLessThan(0.0001);
});
