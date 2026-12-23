// SPDX-License-Identifier: Apache-2.0

/**
 * The most points a decoder holds from one GPX or TCX document, or from one
 * FIT file read as a route: **1 500 000**.
 *
 * The points are counted as well as the bytes. A file with more is refused at
 * the first one past the limit, before it is made. (A FIT file read as an
 * activity has a count of its own, `MAXIMUM_FIT_MESSAGES`.)
 *
 * How the number was chosen, so that no ride or route a rider has meets it:
 *
 * - a point with a place to five decimals, a height and a time is 90
 *   characters of GPX or more, and longer in TCX, so the longest document read
 *   (`MAXIMUM_XML_DOCUMENT_BYTES`) holds fewer than 1 500 000 of them;
 * - the longest route a profile is built for is written back out by this
 *   package as `MAXIMUM_PROFILE_SAMPLES` points, 800 001, and must read again;
 * - the longest ride the app places on a timeline, 48 hours, is 172 800
 *   points at one a second, and would need more than eight a second.
 *
 * `point-limit.test.ts` holds the number to the first two.
 */
export const MAXIMUM_POINTS = 1_500_000;
