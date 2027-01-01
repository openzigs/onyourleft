// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The game's season clock — #1622, the foundation of epic #1621.
 *
 * Two answers from one calendar day: **which holiday is on**, if any, and
 * **how far into autumn and winter the route's own nature is**. Nothing here
 * draws; #1623 to #1627 read the {@link Season} a view is handed through
 * `port.ts` §`GameView.setSeason`.
 *
 * ## Whose date, owner ruling (a) of 2026-10-24
 *
 * - **Nature follows the ROUTE**: its hemisphere (`world.ts`
 *   §`routeHemisphere`) and how far it is from the equator. 15 January is
 *   winter on a route at 45° N and summer on one at 34° S.
 * - **Holidays follow the RIDER's local date at ride start**, held for the
 *   whole ride. `GameView` reads the day once, when a live ride starts; a ghost
 *   or a past activity never supplies it.
 *
 * ## Windows, owner ruling (b)
 *
 * Halloween is 24 October to 1 November, winter lights 1 December to 6
 * January, both inclusive, in the rider's local calendar. Winter lights cross
 * the new year, which is why {@link holidayOn} names both ends of it.
 *
 * ## Reads no clock, except {@link deviceToday}
 *
 * Every other function here is pure: an instant and a time zone in, a day out.
 * {@link deviceToday} is the one place the device's clock is read, and it is
 * the default `GameView` falls back to when no `today` is injected.
 *
 * ⚠️ **No latitude is ever formatted into a string here** (ADR 0004 D): the
 * route's latitude arrives as a magnitude and is only compared and scaled.
 */

/** A local calendar day. `month` is 1 to 12. */
export interface CalendarDay {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

/** The holidays the game decorates for. */
export type Holiday = 'halloween' | 'winter-lights';

/** Which half of the world a route is in; `unknown` for a route with no positions. */
export type Hemisphere = 'north' | 'south' | 'unknown';

/** How far into autumn and into winter a route's nature is, each 0 to 1. */
export interface Nature {
  readonly autumn: number;
  readonly winter: number;
  /**
   * How far a leaf still up stays turned once {@link autumn} has gone on
   * without it (#4886): the colour it had when the first of them fell, held to
   * midwinter and gone {@link GREEN_AGAIN_DAYS} after it, before the first new
   * leaf. Absent where there is nothing to hold. @see bare-trees.ts leavesIn
   */
  readonly held?: number;
  /**
   * How far the wild flowers are over, 0 with all of them out to 1 with none
   * (#4965): going through autumn, gone until spring, and back in it. Not
   * worked out from the two weights, which are the same on a day of December
   * and one of February. Absent while all are out. @see ground-cover.ts flowerShare
   */
  readonly flowersOver?: number;
  /**
   * How much of the snow that lies above the tree line from autumn to spring
   * has melted, 0 with all of it down to 1 with only what lies all year
   * (#5026). By the date alone where there are seasons, and always 1 where
   * there are none. Absent while none has melted: all through
   * {@link winter}. @see world.ts snowCoverIn
   */
  readonly snowMelted?: number;
}

/** What a view is told when a ride starts. @see GameView.setSeason */
export interface Season {
  /** The holiday on the rider's day, or none — also none when decorations are switched off. */
  readonly holiday: Holiday | undefined;
  /** The route's own season. Never touched by the decorations switch. */
  readonly nature: Nature;
}

/** No holiday and no seasonal nature: what a view holds before it is told anything. */
export const NO_SEASON: Season = { holiday: undefined, nature: { autumn: 0, winter: 0 } };

/** The local calendar day of `instantMs` in `timeZone` (IANA), via Intl. Reads no clock. */
export function calendarDayAt(instantMs: number, timeZone: string): CalendarDay {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    calendar: 'gregory',
    numberingSystem: 'latn',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(instantMs);
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((each) => each.type === type)?.value);
  return { year: part('year'), month: part('month'), day: part('day') };
}

/** Today on this device, in its own time zone. The one function here that reads a clock. */
export function deviceToday(): CalendarDay {
  return calendarDayAt(Date.now(), new Intl.DateTimeFormat().resolvedOptions().timeZone);
}

/**
 * Parse a strict `YYYY-MM-DD` that names a real day; `undefined` otherwise.
 * Read by the owner's page (`realistic/config.ts` §`dateFrom`, its `?date=`)
 * and by the demo's showcase (`demo/stage.ts`, #1653), whose season moments
 * are fixed dates. A ride reads its day from the device (`deviceToday`),
 * never from text.
 */
export function parseCalendarDay(text: string): CalendarDay | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (match === null) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) return undefined;
  if (day < 1 || day > daysInMonth(year, month)) return undefined;
  return { year, month, day };
}

/** The holiday on a day, by owner ruling (b)'s inclusive windows. */
export function holidayOn(day: CalendarDay): Holiday | undefined {
  if ((day.month === 10 && day.day >= 24) || (day.month === 11 && day.day <= 1)) {
    return 'halloween';
  }
  if (day.month === 12 || (day.month === 1 && day.day <= 6)) return 'winter-lights';
  return undefined;
}

/**
 * The days of a 365-day year a season is centred on, and how far either side
 * of that centre it reaches — for the NORTHERN hemisphere; the southern is the
 * same half a year on. Judgements, stated as such: autumn's colour from early
 * September to mid-December, peaking in late October; winter's bareness from
 * mid-November to the end of March, deepest in late January.
 */
const AUTUMN_CENTRE_DAY = 298; // 25 October
const AUTUMN_HALF_WIDTH_DAYS = 55;
const WINTER_CENTRE_DAY = 20; // 20 January
const WINTER_HALF_WIDTH_DAYS = 70;
const DAYS_IN_YEAR = 365;
const HALF_YEAR_DAYS = DAYS_IN_YEAR / 2;

/** How far autumn still is on the day winter begins, 0 to 1: {@link Nature.held} at full strength. */
const HELD_AUTUMN =
  1 -
  (WINTER_CENTRE_DAY + DAYS_IN_YEAR - WINTER_HALF_WIDTH_DAYS - AUTUMN_CENTRE_DAY) /
    AUTUMN_HALF_WIDTH_DAYS;

/**
 * Over how many days after midwinter {@link Nature.held} goes: **8**. At 30°,
 * near the lowest latitude where a crown goes bare at all, it is bare from 12
 * to 28 January, so no leaf is up that is seen to change; and what is in leaf
 * from then on is new, and green. A fern, which turns and never sheds, is
 * brown until then.
 */
const GREEN_AGAIN_DAYS = 8;

/** The day autumn's weight leaves nought, 31 August: the first of the wild flowers goes after it. */
const FLOWERS_GO_FROM_DAY = AUTUMN_CENTRE_DAY - AUTUMN_HALF_WIDTH_DAYS;

/**
 * Over how many days the wild flowers go where the seasons are at their full:
 * **33**, so the last is over on 3 October, while the leaves are still turning
 * (#4865). Nearer the equator they go more slowly, by the same share as the
 * seasons are weaker: at 30° the last is over on 22 November.
 */
const FLOWERS_GO_DAYS = 33;

/** The day winter's weight is back at nought, 31 March: every wild flower is out again. */
const FLOWERS_BACK_BY_DAY = WINTER_CENTRE_DAY + WINTER_HALF_WIDTH_DAYS;

/**
 * Over how many days they come back: **24**, so the first is out on 8 March,
 * in spring, as the crowns past 40° come into leaf. By the calendar at every
 * latitude: by the seasons' strength it would be January at 30°.
 */
const FLOWERS_BACK_DAYS = 24;

/**
 * The days the snow above the tree line comes and goes between — #5026:
 * none before **1 October** and all of it down by 11 November, the day winter
 * begins; whole until **16 April** and gone by **26 June**.
 *
 * ⚠️ **Until #5026 it never went**, so a route on a high mountain was white in
 * July. Set from the median snow on the ground of 1991 to 2020 at two stations
 * of the US Natural Resources Conservation Service's SNOTEL network in the
 * Colorado Front Range, whose daily medians anybody can read
 * (wcc.sc.egov.usda.gov/reportGenerator): at Echo Lake (936), 3 249 m and
 * 39.66° N, the median is above nothing from early October, at its most on
 * 1 May and nothing from 1 June; at Loveland Basin (602), 3 478 m, it goes by
 * the middle of June. With `world.ts`'s two lines those days leave Echo Lake
 * whole on 1 May and bare on 1 June, and Loveland Basin bare by 9 June.
 */
const SNOW_COMES_FROM_DAY = 274;
const SNOW_GOES_FROM_DAY = 106;
const SNOW_GONE_BY_DAY = 177;

/**
 * Between these magnitudes of latitude the seasons go from none to full. The
 * tropics have no autumn colour or bare winter worth drawing; past 40° the
 * seasons are as strong as the game draws them.
 */
const SEASONS_FROM_DEGREES = 23.44;
const SEASONS_FULL_DEGREES = 40;

/** 0..1 weights for the route's season; all 0 when the hemisphere is unknown. */
export function natureOn(day: CalendarDay, hemisphere: Hemisphere, absLatitude: number): Nature {
  if (hemisphere === 'unknown') return NO_SEASON.nature;
  const strength = latitudeStrength(absLatitude);
  // No winter there ever lays snow that a summer takes away.
  if (strength === 0) return { ...NO_SEASON.nature, snowMelted: 1 };
  const northern = dayOfYear(day) + (hemisphere === 'south' ? HALF_YEAR_DAYS : 0);
  const winter = peak(northern, WINTER_CENTRE_DAY, WINTER_HALF_WIDTH_DAYS);
  const held = strength * HELD_AUTUMN * greenAgain(northern);
  const over = flowersOver(northern, strength);
  const melted = snowMelted(northern);
  return {
    autumn: strength * peak(northern, AUTUMN_CENTRE_DAY, AUTUMN_HALF_WIDTH_DAYS),
    winter: strength * winter,
    ...(winter > 0 && held > 0 ? { held } : {}),
    ...(over > 0 ? { flowersOver: over } : {}),
    ...(melted > 0 ? { snowMelted: melted } : {}),
  };
}

/**
 * The whole of what a view is told: the holiday, unless decorations are off,
 * and the route's nature, whatever the switch says.
 */
export function seasonOn(
  day: CalendarDay,
  hemisphere: Hemisphere,
  absLatitude: number,
  decorations: boolean,
): Season {
  return {
    holiday: decorations ? holidayOn(day) : undefined,
    nature: natureOn(day, hemisphere, absLatitude),
  };
}

function latitudeStrength(absLatitude: number): number {
  // Defensive, for a direct caller: the product path never passes a NaN here.
  if (!Number.isFinite(absLatitude)) return 0;
  const share =
    (absLatitude - SEASONS_FROM_DEGREES) / (SEASONS_FULL_DEGREES - SEASONS_FROM_DEGREES);
  return Math.min(1, Math.max(0, share));
}

/** 1 at `centre`, falling straight to 0 at `halfWidth` days either side, round the year. */
function peak(dayNumber: number, centre: number, halfWidth: number): number {
  const after = daysAfter(dayNumber, centre);
  return Math.max(0, 1 - Math.min(after, DAYS_IN_YEAR - after) / halfWidth);
}

/** 1 to midwinter, and 0 from {@link GREEN_AGAIN_DAYS} after it. Read only while it is winter. */
function greenAgain(dayNumber: number): number {
  const after = daysAfter(dayNumber, WINTER_CENTRE_DAY);
  return after > HALF_YEAR_DAYS ? 1 : Math.max(0, 1 - after / GREEN_AGAIN_DAYS);
}

/** {@link Nature.flowersOver}: how far they have gone since autumn began, or how far off their return is, whichever is less. */
function flowersOver(dayNumber: number, strength: number): number {
  const since = daysAfter(dayNumber, FLOWERS_GO_FROM_DAY);
  const left = daysAfter(FLOWERS_BACK_BY_DAY, FLOWERS_GO_FROM_DAY) - since;
  return Math.min(1, (strength * since) / FLOWERS_GO_DAYS, Math.max(0, left / FLOWERS_BACK_DAYS));
}

/** {@link Nature.snowMelted}: how far it has gone since spring, or how much has yet to come down, whichever is less. */
function snowMelted(dayNumber: number): number {
  const going = daysAfter(dayNumber, SNOW_GOES_FROM_DAY);
  const whole = daysAfter(WINTER_CENTRE_DAY - WINTER_HALF_WIDTH_DAYS, SNOW_GOES_FROM_DAY);
  const comes = daysAfter(SNOW_COMES_FROM_DAY, SNOW_GOES_FROM_DAY);
  const gone = daysAfter(SNOW_GONE_BY_DAY, SNOW_GOES_FROM_DAY);
  return Math.min(1, going / gone, Math.max(0, (whole - going) / (whole - comes)));
}

/** How many days `dayNumber` is after `centre`, round the year: 0 to 365. */
function daysAfter(dayNumber: number, centre: number): number {
  return (((dayNumber - centre) % DAYS_IN_YEAR) + DAYS_IN_YEAR) % DAYS_IN_YEAR;
}

/** Day of a 365-day year, 1 January being 1; 29 February counts as 1 March's neighbour. */
function dayOfYear(day: CalendarDay): number {
  let total = 0;
  for (let month = 1; month < day.month; month += 1) total += daysInMonth(2001, month);
  return total + day.day;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}
