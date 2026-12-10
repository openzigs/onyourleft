// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the ride HUD shows, as data — #94, minus its markup.
 *
 * ## The one rule this file exists to enforce
 *
 * #94's second acceptance criterion:
 *
 * > *"**A dropped sensor is visually distinct from a zero reading.** A test
 * > drives the HUD with (a) connected-and-zero-power and (b) disconnected, and
 * > asserts the two render differently. This names the failure being prevented:
 * > a rider who cannot distinguish these stops trusting the app."*
 *
 * A rider seeing `0 W` has to know whether they stopped pedalling or the trainer
 * dropped, because those are opposite situations. So a stale reading here
 * renders as {@link NO_READING} — a dash — and **never as a number**. The tint is
 * secondary and deliberately so: a rider with a colour-vision deficiency, or one
 * squinting at a bar-mounted phone in sunlight, gets the distinction from the
 * *glyph* rather than from the colour. `views/AnalysisView.tsx` makes the same
 * argument in the same words for the same reason.
 *
 * ⚠️ Suppressing the number is not a display nicety, it is the honest reading.
 * We do not know what the rider is doing while the link is down; a last-known
 * value shown as current is a claim we cannot support, and it is exactly what a
 * rider would pace off.
 *
 * ## And the rule after it
 *
 * #94's fourth criterion: *"The HUD reads from the simulation state, never
 * computes its own"*. Everything below is a **format** of a value produced
 * elsewhere — `simulation.ts` for speed, distance, gradient and the headwind
 * (#335, resolved by `route/wind.ts` on the same step the physics used it),
 * `pacer/gap.ts` for the gap, the sensors for cadence and heart rate. There is
 * no arithmetic in this file beyond unit conversion, rounding and taking a
 * magnitude, and that is checked by `fields.test.ts` asserting the displayed
 * distance is the state's own number.
 */

import {
  metresPerSecond,
  powerZones,
  zoneOf,
  type GapInput,
  type Kilograms,
  type Metres,
  type PacerGap,
  type RouteProfile,
  type TimeInZones,
  type Watts,
} from '@onyourleft/domain';
import type { UnitSystem } from '@onyourleft/store';

import {
  CALORIES_BASIS_TEXT,
  CALORIES_LABEL,
  CALORIES_UNIT,
  caloriesValue,
  noCaloriesReason,
} from '../../detail/CaloriesFact';
import { formatDuration, formatTimeOfDay } from '../../format';
import type { RideTotals } from '../../recording/totals';
import {
  distanceUnit,
  formatDistance,
  formatSmallDistance,
  formatSpeed,
  smallDistanceUnit,
  type Measurement,
} from '../../units/format';
import { DAYS_IN_WEEK, roundTally, type Round, type WeekProgress } from '../delivery/round';
import type { GhostOutcome } from '../ghost-outcome';
import { PACER_DOING_TEXT, PACER_OWN_PACE_TEXT, type PacerDoing } from '../pacer-doing';
import type { GameState } from '../simulation';

import { DRAFT_FULL_SCALE_PERCENT } from './draft-scale';
import type { HudPowerView } from './hud-layout-preference';
import { groupRideReadings, type GroupRideHud } from './group-ride-hud';
import { lapRaceReadings, type LapRaceHud } from './lap-race-hud';
import { planLap, planProgress } from './plan';

/** What a HUD shows where it has no trustworthy number. An em dash. */
export const NO_READING = '—';

/** One sensor's current reading. */
export interface SensorReading {
  readonly value: number | undefined;
  /** Whether the link is up and reporting. @see fields.ts header */
  readonly live: boolean;
  /**
   * Whether any paired sensor supplies this channel **at all**.
   *
   * ⚠️ **The third state, and leaving it out is a false alarm on every ride.**
   * `ride/metrics.ts` puts it plainly: *"a channel nobody is paired for is not
   * 'unavailable' — it was never available, and telling a rider with no heart
   * rate strap that their heart rate has been lost is a false alarm on every
   * ride."* This field was added when the HUD was wired to the real controller
   * and its `MetricState` turned out to carry three states where this carried
   * two: `unpaired` and `stale` both arrive as "not live", and rendering them
   * the same way says a strap the rider does not own has dropped.
   *
   * Defaults to `true` where a caller omits it, so the common case — a paired
   * sensor that went quiet — reads as the alarm it is.
   */
  readonly paired?: boolean | undefined;
}

/** A field on the HUD. */
export interface HudReading {
  /** Stable across renders, so a field is found by position rather than by reading. */
  readonly key: string;
  readonly label: string;
  /** Already formatted, or {@link NO_READING}. */
  readonly value: string;
  readonly unit: string;
  /** Whether the underlying sensor is down. Drives the tint *and* the value. */
  readonly stale: boolean;
  /**
   * A short phrase the number on its own does not carry, rendered small and
   * under it (#255).
   *
   * ⚠️ **It exists so that the big number stays a number.** The gap field used
   * to put its direction inside {@link value} — `12 s behind` — which set a
   * three-word sentence in the 2.5 rem type `theme.css` gives a HUD value, in a
   * 7 rem grid cell. Every other field on this screen is a magnitude and a
   * unit, and the one a rider most needs at a glance was the one that was not.
   *
   * Rendered inside the same `dd` as the value, so a screen reader announces
   * the label, the number, its unit and this phrase as one reading rather than
   * as two.
   */
  readonly detail?: string | undefined;
  /**
   * What a screen reader hears **in place of** {@link detail} — #3655: a
   * group ride's *Front in 2 riders · ~50 s* is drawn short, with a middle dot
   * and a tilde a screen reader reads as symbols or not at all, and is heard
   * as *Front in 2 riders, about 50 seconds*. `HudCore.tsx` hides the drawn
   * phrase from the accessibility tree and puts this, visually hidden, in the
   * same `dd`. Absent on every other field, whose phrase is read as drawn.
   */
  readonly detailSaid?: string | undefined;
  /**
   * That {@link value} is a **word** rather than a magnitude, so it is set
   * smaller — #259.
   *
   * ⚠️ **A layout flag in a pure function, and it is here rather than in the
   * stylesheet because CSS cannot ask the question.** `theme.css` gives a HUD
   * value 2.5 rem inside a `repeat(auto-fit, minmax(7rem, 1fr))` grid track. A
   * track never grows past its content the way a flex item does — the `7rem`
   * is a floor, not an `auto` — and a **single word has no break opportunity**,
   * so a word wider than the track spills across the field beside it and sits
   * on top of that field's number. Measured in the repository's pinned
   * Chromium: `Matched` is 151 px, against a track that is 118 px wherever the
   * grid resolves to five columns — which is a phone in landscape and every
   * window from 686 px up. (This used to name a 114 px track at 390 px; #266
   * re-measured it through the product's own ancestor chain and 390 px portrait
   * is the one width at which the words fit. `browser/hud.browser.spec.ts`.)
   *
   * {@link detail} exists for the other half of this: #255 moved the gap's
   * *phrase* out of the value for exactly this reason, and #259 walked back
   * into it with one word instead of three. Breaking the word instead would be
   * worse than either — `Finish`, `Beat` and `Match` on a line of their own are
   * different words, on a panel #94 requires to be glanceable.
   *
   * Absent means a number, which is every other field. `LEVEL` is left a number
   * deliberately: it measures 89 px and fits, and changing what an untouched
   * field renders at is not this issue's to do.
   */
  readonly word?: boolean | undefined;
  /**
   * A gauge drawn under the value — #787, the draft's (#327's indicator
   * criteria): how far toward its full scale the value is, from 0 to 1.
   * ⚠️ **Never the only carrier**: the value is the number and {@link detail}
   * says what full scale is, so the gauge is `aria-hidden` and a rider who
   * cannot see it loses nothing. Absent on every other field.
   */
  readonly gauge?: number | undefined;
  /**
   * That the field is warning of something — #1904, a lap race's hit coming
   * (`lap-race-hud.ts` §`incomingHit`). It draws the field with a thick dashed
   * outline (`theme.css` §"A LAP RACE ON THE HUD"), a shape rather than a
   * tint, so the warning is never carried by colour alone (SC 1.4.1).
   * ⚠️ **Never the only carrier**: {@link detail} says what is coming in
   * words. Absent on every other field.
   */
  readonly alert?: boolean | undefined;
  /**
   * Which way the road goes — #2071, the gradient's alone: a small slope glyph
   * drawn beside its unit, rising for `up`, falling for `down`, flat for
   * `level` (`HudCore.tsx` §`SlopeGlyph`). ⚠️ **Never the only carrier**: the
   * value's own sign says it (`gradientReading`), so the glyph is
   * `aria-hidden`. Absent on every other field.
   */
  readonly slope?: 'up' | 'down' | 'level' | undefined;
  /**
   * The grade the value SHOWS, as a number — #2291, the gradient's alone:
   * `HudCore.tsx` colours the digits and the slope glyph by its band
   * (`look-ahead.ts` §`gradeBand`), so the colour is the band of the number a
   * rider reads, never of a grade the rounding hid. ⚠️ **Never the only
   * carrier**: the number is the reading. Absent on every other field.
   */
  readonly grade?: number | undefined;
  /**
   * The power zone, drawn — #2077, the zone indicator's alone. `current` is
   * the zone the rider is in now, 1 to 7, and draws {@link value}'s number on
   * that zone's colour; `undefined` with no live power. `shares` is this
   * ride's time in each zone as a fraction of the time power was read, drawn
   * as a thin bar under the name. ⚠️ **Never the only carrier**: the value is
   * the zone's number and {@link detail} its name, so the colour and the bar
   * are `aria-hidden`. Absent on every other field.
   */
  readonly zone?:
    { readonly current: number | undefined; readonly shares: readonly number[] } | undefined;
  /**
   * Which way the value is taken — #2420, the power field's alone: `3 s` for
   * the 3-second average and `instant` for the reading as it arrives, drawn
   * after the label and inside its `dt`, so the term a screen reader
   * announces is *Power (3 s)* as the eye reads it. Its own element because
   * `theme.css` sets a label in capitals, and `3 S` is not a unit.
   * Absent on every other field, and on the power field where no choice was
   * handed in (the demo).
   */
  readonly qualifier?: string | undefined;
  /**
   * That the rider is IN the draft — #2426, the Draft field's alone, by
   * `room-ride.ts` §`draftEvent`'s one 10 % / 5 % state (the same state that
   * gives the room's spoken cue, so what is seen and what is heard never
   * disagree). `HudCore.tsx` draws the shelter mark (§`ShelterMark`, an arch
   * over a filled pocket) beside the label and a heavier outline round the
   * field; {@link detail} says *"In the draft"*. ⚠️ **Never colour alone**
   * (SC 1.4.1): the glyph, the outline and the words each say it. Absent on
   * every other field, and on the Draft field out of the draft.
   */
  readonly sheltered?: boolean | undefined;
  /**
   * Words a screen reader hears after {@link detail} and nobody sees — #2426:
   * the gauge's full scale (*"at most 59 %"*) while {@link detail} says the
   * rider is in the draft, so the scale is never lost to a rider who cannot
   * see the gauge. Drawn visually hidden inside the same `dd`. Absent on every
   * other field.
   */
  readonly said?: string | undefined;
  /**
   * Words a screen reader hears after {@link unit} and nobody sees — #2472:
   * a SOLO ride's Draft field draws its unit as the `%` alone, to keep it on
   * its number's line in the tablet's narrowest track (#2425, #2130), and
   * this gives a screen reader back what it is a share of: *"34 % of drag"*,
   * as a room's field draws it. Drawn visually hidden inside the unit, so
   * what is drawn does not change. Absent on every other field.
   */
  readonly unitSaid?: string | undefined;
}

/**
 * How large a reading is drawn — the HUD's hierarchy, and **only** that (#423).
 *
 * ## The decision, recorded because #423 asks for it to be
 *
 * Until #423 every field was the same 2.5 rem in one grid of equals. Full-bleed
 * puts the instruments on top of the road, so every square centimetre a panel
 * takes is road a rider cannot see, and a grid of nine equal fields is the most
 * expensive way to spend it. So there are two tiers:
 *
 * | tier | fields | why |
 * |---|---|---|
 * | `primary` | power, cadence, heart rate, gradient | the three a rider **steers the effort by**, read every few seconds — each is a live sensor, and each is what an interval is ridden to — and, since #2071, the road they are steering it ON |
 * | `secondary` | speed, to go, moving time, elapsed time, clock, every gap, wind | **consequences and context**, read every few minutes. Speed on a trainer is what the simulation made of the power; to-go, the two ride times, the clock, the gaps and the wind change slowly |
 *
 * ⚠️ **The gradient is primary since #2071, and a reviewer who remembers it
 * secondary — "felt through the pedals before it is read" — is reading the
 * old file.** The owner, 2026-11-03: *the grade is hard to see*. It is the
 * number that says why the same effort is suddenly slower and what the next
 * minute will ask, so it is drawn at the primary size, SIGNED (`+4.5`,
 * `-2.0`), with a slope glyph beside its unit ({@link HudReading.slope}).
 * Where it is drawn on each layout is `theme.css` §"THE GRADIENT, PRIMARY":
 * on an upright phone too narrow or too short for four primary readings it
 * keeps the secondary size, in the secondary panel's first cell.
 *
 * ⚠️ **Moving time is secondary, decided for #1111.** It is not a sensor and
 * nothing is ridden TO it second by second: it climbs at one second a second,
 * and a rider reads it the way they read the distance to go — now and then,
 * to know how far into the ride they are. A primary slot would also cost the
 * road the most: the primary tier is four 2.5 rem readings across the top
 * since #2071, and a fifth there would widen the corner a rider's eye goes to
 * first for the one number on the HUD that tells them nothing about the
 * effort.
 *
 * ⚠️ **The order {@link hudReadings} returns** puts the four primary
 * readings first, then the rest; since #2071 the gradient is fourth and speed
 * fifth. Nothing reads it by position: the view and the announcer look a
 * reading up by key. The tier decides a size and which corner.
 *
 * ⚠️ **This is NOT a statement about which readings are SPOKEN.**
 * [#395](https://github.com/openzigs/onyourleft/issues/395) asks that question
 * for speech and it has a different answer space: a reading worth a large
 * glyph is not thereby worth interrupting a rider's audio for, and a gap that
 * is glanced at once a minute may be exactly the thing worth *announcing* when
 * it changes sign. Nothing here should be read as a default for it, and
 * nothing in `HudPanel.tsx` keys any `aria-live` behaviour off this value.
 */
export type ReadingTier = 'primary' | 'secondary';

/**
 * The keys of the primary tier. @see ReadingTier
 *
 * A set of keys rather than a field on {@link HudReading}, so the whole of the
 * decision is in one place a reviewer can read — and so a field added to
 * {@link hudReadings} lands in the *secondary* tier until somebody decides
 * otherwise, which is the cheap direction to be wrong in: a secondary reading
 * costs the road less.
 */
const PRIMARY_READING_KEYS: ReadonlySet<string> = new Set([
  'power',
  'cadence',
  'heartRate',
  'gradient',
]);

/** The key of the gradient field — #2071. @see gradientReading */
export const GRADIENT_KEY = 'gradient';

/** Which tier a reading is drawn in. @see ReadingTier */
export function readingTier(reading: HudReading): ReadingTier {
  return PRIMARY_READING_KEYS.has(reading.key) ? 'primary' : 'secondary';
}

/** One rider being raced, and how far ahead of the rider they are. */
export interface ChasedGap {
  /** Which of the two this is. Decides the label, and nothing else. */
  readonly to: 'bot' | 'ghost';
  /**
   * Whose ghost, when it is ANOTHER rider's — #331: their display name, which
   * labels the field in place of "Your best". Still one participant, read as
   * a distance and a direction word (ADR 0039 D-3, D-4.2): never a place.
   */
  readonly who?: string | undefined;
  /** Signed the way `pacer/gap.ts` signs it: positive when they are ahead. */
  readonly gap: PacerGap;
  /**
   * That the race against them is over, and how it went — #259.
   *
   * ⚠️ **Absent while it is still on, and it is the presence of this field
   * rather than the sign of {@link gap} that decides what is shown.** Once the
   * attempt has stopped, the gap to it goes on growing for as long as the rider
   * keeps pedalling, and quoting it says *"it is 40 s up the road"* about a
   * rider who crossed the line 40 s ago. It also, eventually, changes sign —
   * which is why the result is decided in `game/ghost-outcome.ts` and carried
   * here rather than re-derived from `gap` in this file. That header is the one
   * to read before anything here is simplified.
   *
   * Only ever produced for a ghost. A bot pacer has no finish: it is generated
   * from an intensity and a route and rides for as long as the rider does.
   */
  readonly outcome?: GhostOutcome | undefined;
  /**
   * That the attempt {@link outcome} settles was ridden in a draft — #2425,
   * ADR 0066 D-5.1, by D-5.6's definition (`solo-draft.ts` §`draftedRide`),
   * latched with the outcome. The settled field then says *"with its draft"*
   * in words. Absent, or `false`, reads exactly as before.
   */
  readonly drafted?: boolean | undefined;
}

/** The AI pacer on the HUD. @see HudInput.aiPacer */
export interface AiPacerHud {
  /** What the pacer rode on the simulation's last step: `GameState.bot.power`, the power its tick rode. */
  readonly watts: number | undefined;
  /** What it is doing (`model-pacer.ts` §`pacerDoing`); `undefined` with no decision in force. */
  readonly doing: PacerDoing | undefined;
}

/** The key of the AI pacer's power — #2864. @see pacerPowerReading */
export const PACER_POWER_KEY = 'pacer-power';

/** The AI pacer's power field's label. ⚠️ Draft wording for the owner. */
export const PACER_POWER_LABEL = 'Pacer power';

/**
 * The AI pacer's power and what it is doing — the owner's ruling of
 * 2026-11-20: its watts, whole, as the rider's own power field is, and the
 * words of `pacer-doing.ts` under them (*"Pacer 185 W · waiting for you"*).
 * A dash before the pacer has ridden a step. Never stale: it is the
 * simulation's, not a sensor's.
 */
export function pacerPowerReading(pacer: AiPacerHud): HudReading {
  const { watts } = pacer;
  return {
    key: PACER_POWER_KEY,
    label: PACER_POWER_LABEL,
    value: watts === undefined || !Number.isFinite(watts) ? NO_READING : String(Math.round(watts)),
    unit: 'W',
    stale: false,
    detail: pacer.doing === undefined ? PACER_OWN_PACE_TEXT : PACER_DOING_TEXT[pacer.doing],
  };
}

/**
 * The room, on the HUD — #783: how many other riders are near, and the gap to
 * ONE rider the rider chose. **Never a list, and never an order, in these
 * fields**: ADR 0021 D-6 and ruling Q8 (2026-09-28) made it "only the gap to
 * one chosen rider". A race's list is its own panel since #1347
 * (ADR 0051, superseding ADR 0028 D-7.7: `room-ride.ts` §`raceStandings`), and
 * a group ride has none.
 */
export interface RoomHud {
  /** How many other riders are drawn near this one — the interest set's size. */
  readonly nearby: number;
  /** The one rider the rider chose to follow, or `undefined` until they choose. */
  readonly chosen?: ChosenRider | undefined;
  /**
   * This rider's draft — #787: the share of their aerodynamic drag the room's
   * draft removed on its last tick, in percent; `'off'` in a room made with
   * drafting off; `undefined` before the room's first frame. ⚠️ **A share of
   * drag, never watts** (ADR 0038 D-5): a watt figure moves with speed and
   * gradient and means nothing on a descent, and there is no field here that
   * could carry one.
   */
  readonly draft?: number | 'off' | undefined;
  /**
   * Whether the rider shows their draft — `game/draft-preference.ts`, on by
   * default since the owner's ruling of 2026-10-15 (ADR 0038's amendment). ⚠️ Not the ROOM's switch: that
   * one is {@link draft} reading `'off'`. Without this the field is absent,
   * and the rider is drafted exactly the same.
   */
  readonly draftShown?: boolean | undefined;
  /**
   * Whether the rider is in the room's draft — #2426: `GameView`'s
   * `inDraftRef`, `room-ride.ts` §`draftEvent`'s 10 % / 5 % state, the one the
   * spoken cue follows. Drawn as the shelter mark ({@link HudReading.sheltered}).
   */
  readonly inDraft?: boolean | undefined;
}

/** The one rider followed. @see RoomHud */
export interface ChosenRider {
  /**
   * What they are called on the HUD. ⚠️ Only ever the room's public projection
   * of the athlete (#774, ADR 0028 D-6.5) — which a race sends (#1347) — and
   * where the room sends none, `Rider N`, which names a seat and no person.
   */
  readonly label: string;
  /** Signed as `pacer/gap.ts` signs it: positive when they are ahead. */
  readonly gap: PacerGap;
  /**
   * Their power-to-weight, when the room publishes one — ruling Q17
   * (2026-09-28): **W/kg only, never watts**, beside another rider's name.
   * There is deliberately no field here that could carry watts: a frame
   * carries neither power nor mass (`@onyourleft/protocol`), and this type is
   * the whole of what the HUD may say about another rider.
   */
  readonly wattsPerKilogram?: number | undefined;
}

/**
 * Where the next house on a Delivery round is from the rider — #2453, as
 * `delivery/ride-round.ts` §`nextHouse` works it out: which side of the road,
 * and how far ahead along it. Stated here rather than imported, so that the
 * HUD, which the stage chooser reaches, reaches none of the round's modules
 * (`stage-chooser-imports.test.ts`); `GameView` hands one to the other, so a
 * shape that drifted would not typecheck.
 */
export interface NextHouseHud {
  readonly side: 'left' | 'right';
  /**
   * Metres along the road to where the house's throw window opens; nought
   * once the rider is inside the window — #2513. Not to the house: level with
   * it, the house is out of frame and the throw is late. At nought the field
   * says to throw ({@link NEXT_HOUSE_TEXT}).
   */
  readonly metres: number;
}

/**
 * A Delivery round, on the HUD — #1812 (epic #1803, the owner's rulings DL2
 * and DL10 of 2026-10-27). The round as `delivery/round.ts` holds it and the
 * week it is ridden in: **counts only**, because a house is a position on the
 * round and nothing here knows which house in the town stands for it (DL11).
 * There is no field on this type that could carry a name, an address or a
 * place, and {@link deliveryReadings} reads only the two it declares.
 */
export interface DeliveryHud {
  readonly round: Round;
  /** The week the round is ridden in: its `day` is the round's day. */
  readonly week: WeekProgress;
  /**
   * The round's score with every crash in it, never below nought — #1816,
   * from `delivery/ride-round.ts` §`DeliveryRide.score`. Not
   * `round.ts` §`RoundTally.score`, which counts deliveries only: the owner's
   * ruling of 2026-10-28 on #1811 takes a crash off the round's score.
   */
  readonly score: number;
  /**
   * The next house still expecting a parcel — #2453, from
   * `delivery/ride-round.ts` §`nextHouse`: which side of the road and how far
   * ahead, from the rider, never where. `undefined` once none is expecting one.
   */
  readonly next: NextHouseHud | undefined;
  /**
   * Whether a crash is being drawn — #2454, `delivery/crash-look.ts`: the
   * Score field says "Crashed" under it for as long as the rider is drawn
   * down, once per crash. The live region's sentence is `delivery-announce.ts`
   * §`deliveryEvents`', as before. Absent is not crashed.
   */
  readonly crashed?: boolean | undefined;
  /**
   * #2970: a built-in level's round, which is kept apart from the week (ADR
   * 0065 D-9.3), so the Score field says no "Day N of 7" under it. Absent is
   * the week's round.
   */
  readonly onLevel?: boolean | undefined;
  /**
   * The latest parcel's landing while it is shown — #2577, from
   * `delivery/ride-round.ts` §`DeliveryRide.landed`: the Score field says
   * under the score whether it reached the house and what it earned
   * ({@link LANDED_TEXT}), for `ride-round.ts` §`LANDING_SHOWN_SECONDS`.
   * "Crashed" wins while a crash is drawn. Absent, nothing landed lately.
   */
  readonly landed?: LandedHud | undefined;
}

/**
 * A parcel's landing on the HUD — #2577: what it was and the points it moved
 * the score by. Stated here rather than imported, for {@link NextHouseHud}'s reason.
 */
export interface LandedHud {
  readonly kind: 'delivered' | 'missed' | 'no-delivery';
  readonly points: number;
}

/** Everything the HUD needs. */
export interface HudInput {
  readonly state: GameState;
  readonly profile: RouteProfile;
  readonly cadence: SensorReading;
  readonly heartRate: SensorReading;
  /**
   * Everyone the rider is racing, and the gap to each.
   *
   * ⚠️ **A list, and #253's second half is what one slot cost.** `withGhost`
   * and `withPacer` are independent choices on the route picker and a rider may
   * make both — at which point the single slot resolved to the bot and the
   * ghost's own gap was computed nowhere and shown nowhere. A rider racing
   * their previous best *and* a pacer was told about the pacer twice over.
   *
   * Empty, or absent, means nothing is being chased and the field shows a dash
   * under the pacer's label — see {@link gapReadings}.
   */
  readonly chases?: readonly ChasedGap[] | undefined;
  /**
   * The room, on a ride in one — #783. Absent on every other ride, so a ride
   * with no room reads exactly as it did. Chosen at the start of the ride and
   * held for it, so its fields never appear or vanish mid-ride.
   */
  readonly room?: RoomHud | undefined;
  /**
   * The rider's draft on a SOLO ride — #2425, ADR 0066: the share of their
   * aerodynamic drag the pacer's and their own ghost's draft removed on the
   * last step, `(1 − k) × 100` from the simulation's own `k`
   * (`simulation.ts` §`GameState.soloDraft`). Drawn as a room's Draft field
   * is ({@link draftField}). Absent — and no field — on a ride with no solo
   * draft, with the solo draft switched off, and with the rider's display
   * preference off (D-6, R-13). Never on a ride in a room, which has its own.
   *
   * `'off'` (#2967): the ride would have drafted the rider and does not,
   * because the rider chose no draft in *Your ride*. The field reads *Off*,
   * and the line under it says {@link DRAFT_DECLINED}.
   */
  readonly soloDraft?: number | 'off' | undefined;
  /**
   * Whether the rider is in the solo draft — #2426: the simulation's own
   * `draftEvent` state (`simulation.ts` §`GameState.soloDraft.inDraft`), drawn
   * as the shelter mark ({@link HudReading.sheltered}). Read only beside
   * {@link soloDraft}.
   */
  readonly soloInDraft?: boolean | undefined;
  /**
   * The AI pacer, on a ride with one — the owner's ruling of 2026-11-20 on
   * #2864: *"Show the pacer's power on the ride screen: its current watts and
   * what it is doing"*. Drawn by {@link pacerPowerReading} beside the gaps.
   * Absent on every other ride, so its HUD reads exactly as it did; chosen at
   * the start of the ride and held for it, so the field never appears or
   * vanishes mid-ride.
   */
  readonly aiPacer?: AiPacerHud | undefined;
  /**
   * The Delivery round, on a Delivery ride — #1812. Absent on every other
   * ride, so an ordinary ride's HUD reads exactly as it did. Chosen at the
   * start of the ride and held for it, as {@link room} is, so its fields never
   * appear or vanish mid-ride.
   */
  readonly delivery?: DeliveryHud | undefined;
  /**
   * A solo lap race, on a ride running one — #1904 (ADR 0060). Absent on every
   * other ride, so an ordinary ride's HUD reads exactly as it did, and chosen
   * at the start of the ride and held for it, as {@link delivery} is.
   */
  readonly lapRace?: LapRaceHud | undefined;
  /**
   * An AI group ride's role strip, on a ride with a group — #3305 (ADR 0101).
   * Absent on every other ride, and chosen at the start of the ride and held
   * for it, as {@link lapRace} is.
   */
  readonly groupRide?: GroupRideHud | undefined;
  /**
   * Which units the rider reads in (#238).
   *
   * ⚠️ **An ordinary parameter, not a React context.** This file is pure —
   * `HudPanel.tsx` is the component — and a pure function that reached for a
   * context would stop being testable as one. `units/context.tsx` records the
   * split.
   *
   * Optional, defaulting to metric, for the reason every other optional field
   * here has one: a caller that has not been given a preference renders the
   * same thing a rider who has never chosen sees, rather than a different
   * thing.
   */
  readonly units?: UnitSystem | undefined;
  /**
   * An open-world ride — #2990: the road goes nowhere in particular, and
   * {@link profile} is only the rolling route's view, about 3 km of road held
   * round the rider, which a new view replaces. So the distance to go and the
   * totals strip's *Route* are dashes, never the view's end or length: each
   * keeps its place (#94), and the spoken "to go" reads the dash as nothing to
   * say (`announce.ts` §`remainingFrom`). Chosen with the card and held for the
   * ride. Absent on every other ride, which reads exactly as it did.
   */
  readonly openEnded?: boolean | undefined;
  /**
   * The ride's moving time, in seconds — #1111. **The recorder's own figure**,
   * `RideSnapshot.movingSeconds`, read through `trainer-port.ts`
   * §`GameTrainerPort.rideMovingSeconds`: the number the saved activity's
   * `movingTime` is written from, on the ride's own clock
   * (`ride/controller.ts` §`rideSeconds`).
   *
   * ⚠️ **There is no second clock, and this file must never grow one.** Not
   * the simulation's `state.elapsed`, not a frame count, not a timer: each of
   * those would go on counting through a pause or an auto-pause the recorder
   * does not count, and an hour in the HUD and the saved ride would disagree
   * about how long the rider rode.
   *
   * The one place the simulation's clock is shown is a ride with NO recorder
   * figure, under its own label, where there is no saved ride to disagree
   * with — #2382, `elapsedTimeReading` — and never as a moving time.
   *
   * `undefined` where nothing is being recorded — no ride controller, or no
   * ride started on the Ride screen — and then the field shows
   * {@link NO_READING}: there is no moving time to quote, and a zero would say
   * the rider has not moved.
   */
  readonly movingSeconds?: number | undefined;
  /**
   * The ride's elapsed time, in seconds, pauses INCLUDED — #2072. **The
   * recorder's again** ({@link movingSeconds} says why there is no other
   * clock): `RideSnapshot.elapsedSeconds`, the recorder session's
   * `elapsedTime`, read through `trainer-port.ts`
   * §`GameTrainerPort.rideElapsedSeconds`. It is worked out from the
   * instants the recording was told about (`domain/recording/session.ts`
   * §`elapsedTime`), so a timer that fires while no reading arrives moves it
   * no more than it moves the moving time — and it is the figure the saved
   * activity's `elapsedTime` is written from.
   *
   * ⚠️ **Never derived from {@link movingSeconds}**, nor the other way round:
   * the two differ by exactly the time paused, which is the whole of what a
   * rider reading both is told.
   *
   * `undefined` where nothing is being recorded, and then — since #2382 —
   * the field is not a dash: it shows the RIDE's own clock instead, under
   * another label ({@link elapsedTimeReading} says which, and why it is not
   * a second clock beside this one).
   */
  readonly elapsedSeconds?: number | undefined;
  /**
   * The ride so far — how far, how much climbing, what average power — #2076.
   * **The recorder's**, as the two times are: `RideSnapshot.totals`, read
   * through `trainer-port.ts` §`GameTrainerPort.rideTotals`, which is
   * `recording/totals.ts` §`rideTotals` over the series and laps the saved
   * ride is written from. Never the simulation's odometer: *To go* is the
   * course's, and *Distance* is what the saved ride will say.
   *
   * `undefined` where nothing is being recorded, and then each of the three
   * fields shows {@link NO_READING}.
   */
  readonly rideTotals?: RideTotals | undefined;
  /**
   * What the rider weighs, as they set it — #2077's W/kg. **The weight the
   * physics rides** (`GameView.tsx` §`riderMass`, through `athlete/mass.ts`
   * §`riderMassFor`), and `undefined` when none is set: then *W/kg* is a dash,
   * never a figure of the default weight the physics falls back to, and no
   * prompt appears mid-ride.
   */
  readonly riderMass?: Kilograms | undefined;
  /**
   * The rider's own threshold power, or `undefined` when none is set — #2077.
   * No threshold, no zone indicator: a zone of a threshold the rider never set
   * is a guess (`GamePort.ownThresholdPower`).
   */
  readonly thresholdPower?: Watts | undefined;
  /**
   * The recorder's time in each power zone of {@link thresholdPower} — #2077's
   * time-in-zone bar (`trainer-port.ts` §`GameTrainerPort.ridePowerZoneTime`).
   * `undefined` with nothing recorded, and then the bar is empty.
   */
  readonly powerZoneTime?: TimeInZones | undefined;
  /**
   * The device's own time, now — #2072: the time of day, shown `HH:MM` under
   * the label *Clock* ({@link clockReading}). Not a ride figure and not a
   * clock of the ride's: what a rider with the phone's own status bar hidden
   * under a full-bleed ride (`shell/immersive.ts`) cannot otherwise see.
   *
   * ⚠️ **Absent means the field is absent**, not a dash: the demo (#1650)
   * passes none, and a ride's HUD always does (`HudPanel.tsx`). The choice is
   * made by the caller and never changes mid-ride, so no field moves under a
   * rider ({@link hudReadings}).
   */
  readonly timeOfDay?: Date | undefined;
  /**
   * The moving time of the lap in progress, in seconds — #1312. **The
   * recorder's again** ({@link movingSeconds} says why there is no other
   * clock): `RideSnapshot.courseLapSeconds`, its moving time since the rider
   * last crossed the line, read through `trainer-port.ts`
   * §`GameTrainerPort.rideLapSeconds`. `undefined` where nothing is being
   * recorded, and then no lap time is stated. {@link profileReading} is where
   * it is shown, and says why it is not a field of its own.
   */
  readonly lapSeconds?: number | undefined;
  /**
   * How the rider chose to see power, and the 3 s average — #2420. `GameView`
   * hands it in on every ride; absent (the demo), the power field is the raw
   * reading under its plain label, as it was before #2420.
   */
  readonly shownPower?: ShownPower | undefined;
}

/**
 * How the HUD shows power on this ride — #2420.
 *
 * ⚠️ **What the HUD shows, and only that.** The average is
 * `power-average.ts`'s, taken from the readings the simulation was already
 * advanced with; {@link GameState.input} stays the raw reading, and everything
 * else the ride does reads that.
 */
export interface ShownPower {
  readonly view: HudPowerView;
  /**
   * The 3 s average as of this frame, `undefined` while power is not live.
   * Read only in the `average` view.
   */
  readonly average: number | undefined;
}

/** What the power field says of its view, after its label — #2420. */
export const POWER_QUALIFIERS: Readonly<Record<HudPowerView, string>> = {
  average: '3 s',
  instant: 'instant',
};

/** The power a rider's effort fields show: the live flags are the sensor's own. */
interface EffortPower {
  readonly value: number | undefined;
  readonly live: boolean;
  readonly paired: boolean | undefined;
}

/**
 * The power the HUD shows — #2420: the 3 s average in that view while power is
 * live, and otherwise the raw reading. Live, stale and unpaired are the
 * sensor's own in both, so a dropped meter is a dash whichever is chosen.
 */
function effortPower(state: GameState, shown: ShownPower | undefined): EffortPower {
  const raw = state.input.power;
  const averaged =
    shown?.view === 'average' && state.input.live && shown.average !== undefined
      ? shown.average
      : raw;
  return { value: averaged, live: state.input.live, paired: state.input.paired };
}

/**
 * The eight fields #94 names, in a fixed order — and, since #335, a ninth for
 * the wind on the rides that have one.
 *
 * ⚠️ The order is part of the contract, not a layout preference. #94:
 * *"Glanceable, not readable. The rider looks for one second. Numbers must be
 * positioned consistently so they are found by position, not by reading
 * labels."* A field that moved when another became unavailable would defeat
 * that, which is why an unavailable field is still returned — showing a dash —
 * rather than being filtered out.
 *
 * ⚠️ **The gap is the one slot whose count varies, and it varies only between
 * rides.** A rider who chose both a pacer and their own ghost gets two gap
 * fields; one who chose neither gets one dashed one. Both choices are made on
 * the route picker before the ride starts and neither can change while it runs,
 * so nothing moves under a rider mid-ride — which is the property the fixed
 * order exists to protect, rather than the count itself. @see gapReadings
 *
 * ⚠️ **The wind field is the same shape of exception and is deliberately
 * last** — #335. It is present only on a ride the rider set a wind for, and
 * that choice is made on the picker and held for the ride
 * (`simulation.ts` §`SimulationSetup.wind`), so the two rides differ from each
 * other and neither changes under anybody. Putting it after the gaps is what
 * leaves every other field at the index it has always had. @see windReading
 */
export function hudReadings(input: HudInput): readonly HudReading[] {
  const { state } = input;
  const units = input.units ?? 'metric';
  // ⚠️ **To the end of THIS lap, not to a total a rider on a loop never
  // reaches — #296.** This was `max(0, totalDistance - odometer)`, which is
  // exactly the clamp #287 removed from the elevation strip one field over, and
  // it survived for the same reason: no route the product could produce was
  // ever a loop, so `distance` never exceeded `totalDistance` outside a unit
  // test. On a circuit that made this field read `0.00` from the first crossing
  // of the line for the rest of the ride.
  //
  // `planProgress` wraps for a loop and clamps for anything else, so one
  // expression serves both shapes and there is no second rule to drift from the
  // strip beside it — #94's third criterion, which asks that no separately
  // computed value exist to drift at all.
  const remaining =
    (input.profile.totalDistance as number) *
    (1 - planProgress(input.profile, state.ride.distance));
  // ⚠️ **Both go through `units/format.ts`, and that is the whole of #238's
  // second criterion.** This file used to convert and label inline —
  // `(state.ride.speed as number) * 3.6, 'km/h'` and `remaining / 1000, 'km'`
  // — which is why a preference wired only into `format.ts`'s constants would
  // have changed most of the product and left the one screen a rider stares at
  // for an hour unchanged.
  const speed = formatSpeed(state.ride.speed, units);
  // Two decimals rather than the default one, and it is a *precision*
  // argument rather than a unit one: this is a countdown, and a rider watching
  // the last kilometre go past wants the ten-metre digit. `units/format.ts`
  // §Rounding says why the two are kept apart.
  const togo: Measurement =
    input.openEnded === true
      ? { value: NO_READING, unit: distanceUnit(units) }
      : remainingDistance(remaining as Metres, units);
  // ⚠️ **Last, and the position is the decision rather than an afterthought.**
  // The order above is a contract — #94 asks a rider to find a field by
  // position rather than by reading its label — and this is the one field
  // whose *presence* depends on a choice the rider made on the picker. Putting
  // it last means a windless ride and a windy one agree about where every
  // other field is, including the gaps, which already vary in number. It never
  // appears or disappears mid-ride: `simulation.ts` §`SimulationSetup.wind`
  // records that the wind cannot be changed once the ride has started.
  const wind = windReading(state, units);
  // #2420: the power the rider chose to see, for the field, W/kg and the zone.
  const power = effortPower(state, input.shownPower);
  return [
    {
      ...reading('power', 'Power', power.value, 'W', power.live, 0, power.paired),
      ...(input.shownPower === undefined
        ? {}
        : { qualifier: POWER_QUALIFIERS[input.shownPower.view] }),
    },
    reading(
      'cadence',
      'Cadence',
      input.cadence.value,
      'rpm',
      input.cadence.live,
      0,
      input.cadence.paired,
    ),
    reading(
      'heartRate',
      'Heart rate',
      input.heartRate.value,
      'bpm',
      input.heartRate.live,
      0,
      input.heartRate.paired,
    ),
    // #2071: the gradient, primary, so it moved from after the speed to here:
    // the primary readings come first, so splitting the list at the tier
    // boundary moves nothing (`ReadingTier`). Speed went from index 3 to 4;
    // every field from the distance to go on keeps its index.
    gradientReading(state.grade),
    // Speed and distance, like the gradient, come from the simulation, which
    // cannot drop out: it is computation, not a sensor. They are never stale.
    measured('speed', 'Speed', speed),
    measured('remaining', 'To go', togo),
    // #1111: beside the distance to go, the other "how far into it am I". It
    // is always present, so its index is the same on every ride; it moved
    // every gap, room and wind field one place along, once, for every ride.
    movingTimeReading(input.movingSeconds),
    // #2072: the elapsed time beside the moving time, and the time of day
    // beside both. Each is present on every ride (the clock on every ride's
    // HUD), so their indices are the same on every ride; they moved every
    // gap, room and wind field two places along, once.
    elapsedTimeReading(input.elapsedSeconds, state.elapsed),
    ...clockReading(input.timeOfDay),
    // #2076: the ride so far, after the clock and before every gap. Present
    // on every ride (a dash with nothing recorded), so their indices are the
    // same on every ride; they moved every gap, room and wind field three
    // places along, once. After the three times rather than beside *To go*,
    // so the moving time stays the third secondary reading, which is the
    // track `theme.css` sizes from its content (§"THE MOVING TIME'S OWN WIDTH").
    ...rideTotalReadings(input.rideTotals, units),
    // #2077: the rider's own effort, after the ride so far and before every
    // gap: W/kg on every ride, the zone only where a threshold is set (its
    // presence is a choice made off the ride, never changed mid-ride, so a
    // ride with one and a ride without agree about every other field's place).
    wattsPerKilogramReading(power, input.riderMass),
    ...zoneReading(power, input.thresholdPower, input.powerZoneTime),
    ...gapReadings(input),
    // #2864: the AI pacer's power, beside its gap. Only on a ride with the AI
    // pacer, which is never in a room, and held for the ride.
    ...(input.aiPacer === undefined ? [] : [pacerPowerReading(input.aiPacer)]),
    ...roomReadings(input.room),
    // #2425: a solo ride's draft, where a room's would be; a ride runs one.
    ...(input.soloDraft === undefined
      ? []
      : [draftField(input.soloDraft, SOLO_DRAFT_KEY, input.soloInDraft === true)]),
    ...wind,
    // #1812: after the wind, so a Delivery ride agrees with every other ride
    // about where each field is, and an ordinary ride has none of these.
    ...deliveryReadings(input.delivery, units),
    // #1904: a lap race's, last for the same reason. A ride runs one mode.
    ...lapRaceReadings(input.lapRace),
    // #3305: a group ride's role strip, in a lap race's places. A ride runs one mode.
    ...groupRideReadings(input.groupRide, units),
  ];
}

/**
 * The gradient — #2071: signed, one decimal, at the primary size.
 *
 * ⚠️ **Signed with `+` as well as `-`**, unlike the gap and the wind, which
 * carry their direction in a word because *"a minus sign is one glyph wide at
 * arm's length and is the first thing lost"* ({@link timeGap}). Here a word
 * would be a sentence in a primary track, so the sign stays, and it is never
 * the only carrier: {@link HudReading.slope} draws a slope glyph whose angle
 * follows it, and a climb's `+` and a descent's `-` are two different
 * shapes, not one glyph present or absent.
 *
 * ⚠️ **Judged on the ROUNDED value**, as the gap's `Level` is: a grade of
 * -0.04 % displays as `0.0` with a flat glyph, never `-0.0` or `+0.0`, which
 * would claim a direction the digits do not support.
 */
function gradientReading(grade: number): HudReading {
  // The state's `GradePercent` is finite by construction
  // (`@onyourleft/domain` §`gradePercent`), so there is no dash to show.
  // Round the magnitude, so a half rounds away from zero both ways: Math.round
  // alone sends -0.05 to level while +0.05 is +0.1.
  const shown = (Math.sign(grade) * Math.round(Math.abs(grade) * 10)) / 10;
  const slope = shown > 0 ? 'up' : shown < 0 ? 'down' : 'level';
  const magnitude = Math.abs(shown).toFixed(1);
  const value = slope === 'up' ? `+${magnitude}` : slope === 'down' ? `-${magnitude}` : magnitude;
  return {
    key: GRADIENT_KEY,
    label: 'Gradient',
    value,
    unit: '%',
    stale: false,
    slope,
    // `+ 0` so a rounded -0.04 is 0, not -0, for a reader comparing it.
    grade: shown + 0,
  };
}

/** The key of the W/kg field — #2077. @see wattsPerKilogramReading */
export const WATTS_PER_KILOGRAM_KEY = 'wattsPerKilogram';

/** The key of the zone indicator — #2077. @see zoneReading */
export const ZONE_KEY = 'powerZone';

/** Whether a reading is the rider's own effort, W/kg or the zone — #2077. */
export function isEffortReading(reading: HudReading): boolean {
  return reading.key === WATTS_PER_KILOGRAM_KEY || reading.key === ZONE_KEY;
}

/**
 * The rider's W/kg — #2077: the live power over the weight the physics rides,
 * to one decimal, as the room's riders' are shown (ruling Q17 governs only
 * theirs). A dash with no weight set — never a figure of the default weight
 * the physics falls back to (`athlete/mass.ts` §`riderMassFor`) — and a dash,
 * stale, where the power reading is, so a dropped meter is never a W/kg.
 */
function wattsPerKilogramReading(effort: EffortPower, mass: Kilograms | undefined): HudReading {
  const power = effort.value;
  const live = effort.live && power !== undefined && Number.isFinite(power);
  const stale = effort.paired !== false && !effort.live;
  if (mass === undefined || !(mass > 0) || !live) {
    return { key: WATTS_PER_KILOGRAM_KEY, label: 'W/kg', value: NO_READING, unit: '', stale };
  }
  return {
    key: WATTS_PER_KILOGRAM_KEY,
    label: 'W/kg',
    value: (power / mass).toFixed(1),
    unit: '',
    stale: false,
  };
}

/**
 * The zone indicator — #2077: the power zone of the rider's own threshold
 * they are in now, its number as the value and its name under it, on the zone
 * colours of #2039, with this ride's time in each zone as a thin bar. **None
 * at all with no threshold set**, which a test holds. The zones are
 * `@onyourleft/domain` §`powerZones`, the seven the Analysis screen draws.
 */
function zoneReading(
  effort: EffortPower,
  threshold: Watts | undefined,
  time: TimeInZones | undefined,
): readonly HudReading[] {
  if (threshold === undefined || !(threshold > 0)) {
    return [];
  }
  const power = effort.value;
  const live = effort.live && power !== undefined;
  const zone = live ? zoneOf(powerZones(threshold), power) : undefined;
  const covered = time === undefined ? 0 : (time.covered as number);
  const shares =
    time === undefined || !(covered > 0)
      ? []
      : time.perZone.map((spent) => (spent as number) / covered);
  return [
    {
      key: ZONE_KEY,
      label: 'Zone',
      value: zone === undefined ? NO_READING : String(zone.index),
      unit: '',
      stale: effort.paired !== false && !effort.live,
      ...(zone === undefined ? {} : { detail: zone.name }),
      zone: { current: zone?.index, shares },
    },
  ];
}

/** The key of the calorie estimate's field — #2434. @see caloriesReading */
export const CALORIES_KEY = 'calories';

/** The keys of the ride-so-far fields — #2076, and #2434's *Calories*. @see rideTotalReadings */
export const RIDE_TOTAL_KEYS: ReadonlySet<string> = new Set([
  'distance',
  'climbed',
  'averagePower',
  CALORIES_KEY,
]);

/** Whether a reading is one of the ride-so-far fields — #2076. */
export function isRideTotalReading(reading: HudReading): boolean {
  return RIDE_TOTAL_KEYS.has(reading.key);
}

/**
 * *Distance*, *Climbed*, *Avg power* and *Calories* — the ride so far, #2076,
 * and since #2434 the calorie estimate ({@link caloriesReading}).
 *
 * Formats of the recorder's figures ({@link HudInput.rideTotals}) and nothing
 * else: the distance to one decimal in the rider's unit as a ride's distance
 * is shown everywhere, the climb in the rider's small unit (metres or feet),
 * the power in whole watts. Never stale — none is a sensor's — and each a dash
 * with nothing to say: nothing recording, or a climb nobody measured (a ride
 * with no altitude and no course under it), or a ride with no power reading.
 * No load metric of any name (CLAUDE.md §6).
 */
function rideTotalReadings(
  totals: RideTotals | undefined,
  units: UnitSystem,
): readonly HudReading[] {
  const dash = (key: string, label: string, unit: string): HudReading => ({
    key,
    label,
    value: NO_READING,
    unit,
    stale: false,
  });
  const distance =
    totals === undefined
      ? dash('distance', 'Distance', distanceUnit(units))
      : measured('distance', 'Distance', formatDistance(totals.distance, units));
  const climbed =
    totals?.climbed === undefined
      ? dash('climbed', 'Climbed', smallDistanceUnit(units))
      : measured('climbed', 'Climbed', formatSmallDistance(totals.climbed, units));
  const power =
    totals?.averagePower === undefined
      ? dash('averagePower', 'Avg power', 'W')
      : {
          key: 'averagePower',
          label: 'Avg power',
          value: String(Math.round(totals.averagePower)),
          unit: 'W',
          stale: false,
        };
  return [distance, climbed, power, caloriesReading(totals)];
}

/**
 * *Calories* — #2434, the owner's ruling of 2026-11-10: in the ride so far,
 * the always-shown tier, so a rider sees it on the default HUD without
 * changing a setting (and not in the optional totals strip).
 *
 * The recorder's estimate ({@link RideTotals.calories}, `recording/totals.ts`
 * §`recordedRideCalories`): the function and the series the saved ride's
 * figure is worked out from, so the HUD's last figure is the one the ride is
 * saved with (#2076's rule). In the words of the ride's result card and page
 * (`detail/CaloriesFact.tsx`): `≈` and whole kilocalories, so it looks like
 * the estimate it is, with the basis — *estimate from power* or *from heart
 * rate* — as its phrase. A dash with nothing to estimate from, never
 * `0 kcal`, and the card's reason for it as the phrase, worked out from what
 * the RECORDING holds (`RideTotals.recordedHeartRate`), not from the live
 * strap. Never stale: it is not a sensor's, so no *Sensor lost* is said. Not
 * spoken: `announce.ts` names what it says, and this is not among them.
 */
function caloriesReading(totals: RideTotals | undefined): HudReading {
  const calories = totals?.calories;
  return calories === undefined
    ? {
        key: CALORIES_KEY,
        label: CALORIES_LABEL,
        value: NO_READING,
        unit: CALORIES_UNIT,
        detail: noCaloriesReason(
          {
            hasPower: totals?.energy !== undefined,
            hasHeartRate: totals?.recordedHeartRate === true,
          },
          true,
        ),
        stale: false,
      }
    : {
        key: CALORIES_KEY,
        label: CALORIES_LABEL,
        value: caloriesValue(calories),
        unit: CALORIES_UNIT,
        detail: CALORIES_BASIS_TEXT[calories.basis],
        stale: false,
      };
}

/** The key of the moving-time field — #1111. @see movingTimeReading */
export const MOVING_TIME_KEY = 'movingTime';

/** Whether a reading is one of the room's — #783, #787. @see roomReadings */
export function isRoomReading(reading: HudReading): boolean {
  return reading.key.startsWith('room-');
}

/**
 * Whether a reading gives way to the room's on a phone — #1356: the pacer's
 * gap, the ghost's gap (and the dashed field that stands in for both) and the
 * wind. `theme.css` §"A ROOM RIDE ON A PHONE" hides them while a room's
 * readings are on the HUD, and says what that costs. Since #1812 they give way
 * to a Delivery round's readings the same way. Since #2425 a solo ride's
 * draft does too: it is the pacer's and the ghost's, and goes with them.
 */
export function givesWayToTheRoom(reading: HudReading): boolean {
  return (
    reading.key === 'gap' ||
    reading.key.startsWith('gap-') ||
    reading.key === 'wind' ||
    reading.key === SOLO_DRAFT_KEY
  );
}

/**
 * The moving-time field — #1111.
 *
 * `h:mm:ss` from the first second (`format.ts` §`DurationHours`), so the
 * field keeps one shape for the whole ride. No unit: the colons are the unit,
 * as they are on the Ride screen's clock.
 *
 * ⚠️ **Labelled `Moving`, as the Ride screen's clock labels the same figure
 * (`views/RideView.tsx` §`RideClock`), and not `Moving time`**: a secondary
 * track is 5.5 rem at its narrowest, and a two-word label is the one that
 * wraps there on the CI runner's wider fonts (`theme.css` §"COLUMN") — a
 * second label line is a taller row on a HUD with no height to spare.
 *
 * ⚠️ **Never stale.** A dash here means "nothing is being recorded", which is
 * not a sensor that dropped: no *Sensor lost* is said, because nothing was
 * lost.
 *
 * ⚠️ **Past ten hours it is set at the word size** ({@link HudReading.word}),
 * for #259's reason exactly: `10:00:00` is one token with no break
 * opportunity (`theme.css` never breaks it) and a digit wider than
 * `9:59:59`, which is the widest figure the layout was measured at. At
 * 1.5 rem on the CI runner's fonts it would be wider than a 93 px track.
 */
function movingTimeReading(movingSeconds: number | undefined): HudReading {
  return rideTimeReading(MOVING_TIME_KEY, 'Moving', movingSeconds);
}

/** The key of the elapsed-time field — #2072. @see elapsedTimeReading */
export const ELAPSED_TIME_KEY = 'elapsedTime';

/**
 * The label of the ride's own clock, where nothing records — #2382.
 * @see elapsedTimeReading
 */
export const RIDE_CLOCK_LABEL = 'Ride';

/**
 * The elapsed-time field — #2072: the ride's time with its pauses, beside
 * {@link movingTimeReading}'s without them, in the same `h:mm:ss`, never
 * stale, and set at the word size past ten hours for the same reason.
 *
 * ⚠️ **Labelled `Elapsed`, one word, as the Ride screen's clock labels the
 * same figure** (`views/RideView.tsx` §`RideClock`), so the two times on the
 * HUD are told apart by their labels, and `Moving` is not `Moving time` for
 * {@link movingTimeReading}'s reason. Where each is drawn is `theme.css`
 * §"THE CLOCK ROW".
 *
 * ## Where nothing records — #2382
 *
 * A simulated ride, an unrecorded one, or a browser that cannot record has no
 * recorder figure, and until #2382 this field was a dash for the whole ride.
 * There it shows the ride's own clock instead — the simulation's
 * `GameState.elapsed`, which counts from the ride's first step on the wall
 * clock, stall included — under the label
 * {@link RIDE_CLOCK_LABEL}, never `Elapsed`.
 *
 * ⚠️ **One figure or the other, never both, and the label says which.** Both
 * count a pause, but they are not the same clock: the recorder's starts when
 * the recording does and moves only on the instants the recording is told
 * about, while the ride's starts at the ride's first step and moves on the
 * wall clock, so the two would disagree. A rider who reads `Elapsed` reads
 * what the saved activity will say, and `Ride` is only ever on a ride that
 * saves nothing to disagree with.
 *
 * ⚠️ **The ride's clock freezes on screen while the game is paused (no frame
 * runs) and then jumps by the whole pause on resume**: nothing calls
 * `holdAt` on resume, so `advanceTo` credits every step owed since the origin
 * (`simulation.ts`). Whether it should hold instead is the owner's call
 * (#2404's review); `GameView.test.tsx` pins what it does today.
 *
 * The moment a recording runs its figure
 * replaces this one ({@link HudInput.elapsedSeconds} is defined), and
 * {@link movingTimeReading} is never given this fallback: a moving time is
 * the recorder's or a dash.
 *
 * ⚠️ **Same key, same place.** The field keeps {@link ELAPSED_TIME_KEY}, so it
 * is drawn where *Elapsed* is (`theme.css` §"THE CLOCK ROW") and #94's order
 * is unchanged; only its label and its figure differ. `Ride` is shorter than
 * `Elapsed`, so the row it was measured at still holds it.
 */
function elapsedTimeReading(
  elapsedSeconds: number | undefined,
  rideClockSeconds: number,
): HudReading {
  if (elapsedSeconds === undefined) {
    return rideTimeReading(ELAPSED_TIME_KEY, RIDE_CLOCK_LABEL, rideClockSeconds);
  }
  return rideTimeReading(ELAPSED_TIME_KEY, 'Elapsed', elapsedSeconds);
}

/** One of the ride's two times, `h:mm:ss`, or a dash with nothing recorded. */
function rideTimeReading(key: string, label: string, seconds: number | undefined): HudReading {
  const value =
    seconds === undefined || !Number.isFinite(seconds)
      ? NO_READING
      : formatDuration(seconds, 'always');
  return {
    key,
    label,
    value,
    unit: '',
    stale: false,
    ...(value.length > WIDEST_MEASURED_MOVING_TIME.length ? { word: true } : {}),
  };
}

/** The widest moving time the HUD's layout is measured at — #1111. @see movingTimeReading */
const WIDEST_MEASURED_MOVING_TIME = '9:59:59';

/** The key of the time-of-day field — #2072. @see clockReading */
export const CLOCK_KEY = 'clock';

/**
 * The time of day — #2072: `HH:MM` on the device's own clock
 * (`format.ts` §`formatTimeOfDay`), labelled `Clock` — a word that cannot be
 * read as a third ride time beside `Moving` and `Elapsed`. No seconds: it is
 * read the way a wall clock is, and a digit that changes every second is one
 * a glance has to settle on. Absent with no time handed in
 * ({@link HudInput.timeOfDay}).
 */
function clockReading(timeOfDay: Date | undefined): readonly HudReading[] {
  if (timeOfDay === undefined) return [];
  return [
    { key: CLOCK_KEY, label: 'Clock', value: formatTimeOfDay(timeOfDay), unit: '', stale: false },
  ];
}

/**
 * The room's two fields — #783: the one chosen rider's gap, and how many are
 * near. After the gaps and before the wind, so every other field keeps its
 * index on a room ride. @see RoomHud
 */
function roomReadings(room: RoomHud | undefined): readonly HudReading[] {
  if (room === undefined) return [];
  const chosen = room.chosen;
  const followed: HudReading =
    chosen === undefined
      ? { key: 'room-rider', label: 'Following', value: NO_READING, unit: '', stale: false }
      : withPowerToWeight(timeGap('room-rider', chosen.label, chosen.gap), chosen.wattsPerKilogram);
  return [
    followed,
    {
      key: 'room-nearby',
      label: 'Nearby',
      value: String(Math.max(0, Math.floor(room.nearby))),
      unit: room.nearby === 1 ? 'rider' : 'riders',
      stale: false,
    },
    ...(room.draftShown === true
      ? [draftField(room.draft, 'room-draft', room.inDraft === true)]
      : []),
  ];
}

/** The key of the Delivery round's houses field — #1812. @see deliveryReadings */
export const DELIVERY_HOUSES_KEY = 'delivery-houses';

/** The key of the Delivery round's score field — #1812. @see deliveryReadings */
export const DELIVERY_SCORE_KEY = 'delivery-score';

/** The key of the Delivery round's next-house field — #2453. @see deliveryReadings */
export const DELIVERY_NEXT_KEY = 'delivery-next';

/**
 * The words of the next-house field — #2453; this project's own (DL1), naming
 * no place. Since #2513 the field counts down to the throw point, and inside
 * the house's window its value is {@link NEXT_HOUSE_TEXT}`.throwNow` over the
 * side, read as "Throw now, on the right": the owner's approved wording of
 * 2026-11-12, in place of a count that reached nought beside the house.
 */
export const NEXT_HOUSE_TEXT = {
  label: 'Next house',
  left: 'on the left',
  right: 'on the right',
  throwNow: 'Throw now,',
} as const;

/** Whether a reading is one of a Delivery round's — #1812. */
export function isDeliveryReading(reading: HudReading): boolean {
  return reading.key.startsWith('delivery-');
}

/**
 * The Delivery round's fields — #1812: the houses still to deliver, with
 * the round's delivered and missed counts under them, and the round's score,
 * with the day of the week under it; since #2453, between them, how far the
 * next house is and which side of the road it stands on. Three fields rather
 * than five, because on a phone the secondary tier has height for two rows,
 * and `theme.css` §"A ROOM RIDE ON A PHONE" lets the pacer's gap and the wind
 * give way to these as they do to a room's. Words are this project's own
 * (DL1): a house is counted, never named, and nothing here names a place
 * (DL11, ADR 0055) — the next house is a side and a distance from the rider.
 */
function deliveryReadings(
  delivery: DeliveryHud | undefined,
  units: UnitSystem,
): readonly HudReading[] {
  if (delivery === undefined) return [];
  const tally = roundTally(delivery.round);
  const next = delivery.next;
  return [
    {
      key: DELIVERY_HOUSES_KEY,
      label: 'Houses',
      value: String(tally.expecting),
      unit: 'left',
      stale: false,
      // A no-break space binds each count to its word, so a narrow track
      // breaks the phrase after the comma and never between "2" and "missed".
      detail: `${String(tally.delivered)}\u00a0delivered, ${String(tally.missed)}\u00a0missed`,
    },
    next === undefined
      ? {
          key: DELIVERY_NEXT_KEY,
          label: NEXT_HOUSE_TEXT.label,
          value: NO_READING,
          unit: smallDistanceUnit(units),
          stale: false,
        }
      : next.metres > 0
        ? {
            ...measured(
              DELIVERY_NEXT_KEY,
              NEXT_HOUSE_TEXT.label,
              formatSmallDistance(next.metres, units),
            ),
            detail: NEXT_HOUSE_TEXT[next.side],
          }
        : {
            // #2513: inside the house's window, a word and the side, never "0 ft".
            key: DELIVERY_NEXT_KEY,
            label: NEXT_HOUSE_TEXT.label,
            value: NEXT_HOUSE_TEXT.throwNow,
            unit: '',
            stale: false,
            word: true,
            detail: NEXT_HOUSE_TEXT[next.side],
          },
    {
      key: DELIVERY_SCORE_KEY,
      label: 'Score',
      value: String(delivery.score),
      unit: '',
      stale: false,
      // #2970: a level's round is not the week's, so it has no day under it.
      detail:
        delivery.crashed === true
          ? CRASHED_TEXT
          : delivery.landed !== undefined
            ? landedDetail(delivery.landed)
            : delivery.onLevel === true
              ? undefined
              : `Day ${String(delivery.week.day)} of ${String(DAYS_IN_WEEK)}`,
    },
  ];
}

/**
 * What the Score field says under the score for a moment after a parcel
 * lands — #2577, new rider-facing wording for the owner's approval: a word
 * for what happened, then the points it moved the score by, when it moved it.
 */
export const LANDED_TEXT: Readonly<Record<LandedHud['kind'], string>> = Object.freeze({
  delivered: 'Delivered',
  missed: 'Missed',
  'no-delivery': 'Wrong house',
});

/** `Delivered +1`, `Missed`, `Wrong house −1`: the minus sign, not a hyphen. */
function landedDetail(landed: LandedHud): string {
  const word = LANDED_TEXT[landed.kind];
  if (landed.points > 0) return `${word} +${String(landed.points)}`;
  if (landed.points < 0) return `${word} \u2212${String(-landed.points)}`;
  return word;
}

/**
 * What the Score field says under the score while a crash is drawn — #2454,
 * new rider-facing wording for the owner's approval.
 */
export const CRASHED_TEXT = 'Crashed';

/** What the draft field is called (#787). */
export const DRAFT_LABEL = 'Draft';

/**
 * The key of a SOLO ride's draft field — #2425. Not `room-draft`: a key
 * beginning `room-` is a room's reading ({@link isRoomReading}), and on a
 * phone a room's readings take the places of the pacer's, the ghost's and the
 * wind's (`theme.css` §"A ROOM RIDE ON A PHONE"), which a solo ride keeps.
 */
export const SOLO_DRAFT_KEY = 'solo-draft';

/**
 * The room's draft on this rider, as a share of aerodynamic drag — #787,
 * ADR 0038 D-5 — and since #2425 a solo ride's ({@link HudInput.soloDraft}).
 * The unit says what it is a share of, so a small number on a climb, where
 * there is little air to push, reads as a fact and not a fault (#327's
 * indicator criteria). On a ride in a room, or a solo ride that is drafted
 * (behind the pacer or the rider's own ghost): absent everywhere else, on the
 * `NO_READING` precedent — and only when the rider's setting shows it
 * ({@link RoomHud.draftShown}).
 *
 * A number carries a gauge toward {@link DRAFT_FULL_SCALE_PERCENT}, and the
 * phrase under it says what that full scale is (#327: *"the full-scale mark is
 * drawn … If the scale is instead the theoretical maximum, the gauge says
 * so"*). `'Off'` and the dash carry none: there is nothing to measure.
 *
 * #2426: `inDraft` is `room-ride.ts` §`draftEvent`'s state. In the draft, a
 * number is {@link HudReading.sheltered} and the line under it says
 * {@link IN_THE_DRAFT}, with the scale moved to {@link HudReading.said} for a
 * screen reader. `'Off'` and the dash are never sheltered: there is no draft.
 */
function draftField(draft: RoomHud['draft'], key: string, inDraft: boolean): HudReading {
  const base = { key, label: DRAFT_LABEL, stale: false } as const;
  if (draft === 'off') {
    // #2967: a solo ride's draft is off only because the rider said so: the
    // line says it. A room's is the room maker's, and says nothing more.
    return {
      ...base,
      value: 'Off',
      unit: '',
      word: true,
      ...(key === SOLO_DRAFT_KEY ? { detail: DRAFT_DECLINED } : {}),
    };
  }
  if (draft === undefined || !Number.isFinite(draft)) {
    return { ...base, value: NO_READING, unit: '' };
  }
  const percent = Math.max(0, Math.min(100, Math.round(draft)));
  // #2425: the solo field is the tablet tier's narrowest track, where
  // `59 % of drag` does not fit beside its number on the CI runner's
  // rendering, and #2130 keeps every unit on its number's line. A longer line
  // under it wraps at 1024×768 and pushes the notices under the map credit
  // (`ride-attribution.browser.spec.ts` §"#1552"). So a solo draft's unit is
  // the `%` alone, and the line under it is the gauge's scale as a room's is.
  // #2472: and a screen reader still hears "of drag" after it.
  const solo = key === SOLO_DRAFT_KEY;
  const scale = draftScaleText(DRAFT_FULL_SCALE_PERCENT);
  return {
    ...base,
    value: String(percent),
    unit: solo ? '%' : '% of drag',
    ...(solo ? { unitSaid: 'of drag' } : {}),
    ...(inDraft ? { detail: IN_THE_DRAFT, said: scale, sheltered: true } : { detail: scale }),
    gauge: Math.min(1, percent / DRAFT_FULL_SCALE_PERCENT),
  };
}

/**
 * What the Draft field's line says while the rider is in the draft — #2426,
 * approved by the owner on #2421 (2026-11-09, item 4). Seen, and never spoken
 * as an announcement (item 3): a screen reader reads it as part of the field.
 */
export const IN_THE_DRAFT = 'In the draft';

/**
 * What the solo Draft field's line says when the rider chose no draft for
 * the ride — #2967. ⚠️ Draft wording for the owner. Short, for the tablet
 * tier's narrowest track, where the scale's line under a number already fits.
 */
export const DRAFT_DECLINED = 'Your choice';

/** What the gauge's full scale is, in words under the number (#787). ⚠️ Draft wording for the owner. */
function draftScaleText(fullScalePercent: number): string {
  return `at most ${String(fullScalePercent)} %`;
}

/**
 * Ruling Q17: beside another rider's name, W/kg and never watts — added to the
 * phrase under the gap, one decimal, and only when the room published one.
 */
function withPowerToWeight(reading: HudReading, wattsPerKilogram: number | undefined): HudReading {
  if (wattsPerKilogram === undefined || !Number.isFinite(wattsPerKilogram)) return reading;
  const ratio = `${wattsPerKilogram.toFixed(1)} W/kg`;
  return {
    ...reading,
    detail: reading.detail === undefined ? ratio : `${reading.detail}, ${ratio}`,
  };
}

/**
 * The key of the dashed gap field a ride with nobody to chase shows. The demo
 * (#1650) leaves it out: it has no pacer to chase, ever. @see HudCoreProps.withoutPacer
 */
export const EMPTY_GAP_KEY = 'gap';

/**
 * The gap fields: one per rider being chased, or a single dashed one.
 *
 * ⚠️ The placeholder carries the **pacer's** label rather than no label,
 * because a `dt` with nothing in it is a field a rider cannot find by position
 * — which is the whole reason an unavailable field is rendered at all.
 */
function gapReadings(input: HudInput): readonly HudReading[] {
  const chases = input.chases ?? [];
  if (chases.length === 0) {
    return [{ key: EMPTY_GAP_KEY, label: LABELS.bot, value: NO_READING, unit: '', stale: false }];
  }
  return chases.map((chase) => gapReading(chase));
}

/** What each chased rider is called on the HUD. */
const LABELS: Readonly<Record<ChasedGap['to'], string>> = {
  bot: 'Pacer',
  ghost: 'Your best',
};

/**
 * One gap field.
 *
 * ## Whose direction the word describes — #255's first defect
 *
 * ⚠️ **The subject of this phrase is the thing the label names, not the
 * rider.** `pacer/gap.ts` signs its seconds *positive when the bot is ahead*,
 * and this function used to turn that into the word `behind` — which is true
 * of the **rider** and is read under a label that says `Pacer`. A screen reader
 * announced *"Pacer, 12 s behind"*, and the natural reading of that is *the
 * pacer is 12 s behind you*: the exact opposite of what it means. #94's own
 * criterion for this panel is *"glanceable, not readable — the rider looks for
 * one second"*, so a value that has to be reasoned about fails the criterion
 * rather than merely reading awkwardly.
 *
 * So the phrase now names the rider explicitly — `ahead of you` / `behind you`
 * — and the sign is carried the way the label already implies: a positive gap
 * means the chased rider is **ahead of you**. There is no reading of *"Pacer,
 * 12 s ahead of you"* in which the pacer is the one losing.
 */
function gapReading(chase: ChasedGap): HudReading {
  // Keyed by who it is about, so two of them can sit beside each other and a
  // test can name the one it means. `HudPanel` uses the key as its React key.
  const key = `gap-${chase.to}`;
  const label = chase.who ?? LABELS[chase.to];
  // ⚠️ The outcome before every other branch, including the stationary one. A
  // rider who has stopped pedalling still gets a settled result, where the
  // live gap would be a dash — the result does not depend on anybody's current
  // speed and pretending it is unknown would hide something that is known.
  return chase.outcome === undefined
    ? timeGap(key, label, chase.gap)
    : settledGap(key, label, chase.outcome, chase.drafted === true);
}

/**
 * What a settled field adds when the attempt was ridden in a draft — #2425,
 * ADR 0066 D-5.1's words. ⚠️ Draft wording for the owner.
 */
export const WITH_ITS_DRAFT = 'with its draft';

/** A settled race's word where the number was — #259. @see SETTLED */
function settledGap(
  key: string,
  label: string,
  outcome: GhostOutcome,
  drafted: boolean,
): HudReading {
  // `word` because all three of these are — see {@link HudReading.word} for
  // what a word does to a 7 rem grid track at 2.5 rem.
  const { value, detail } = SETTLED[outcome];
  // #2425: in words beside the result, never by colour alone (D-5.1).
  const said = drafted ? `${detail}, ${WITH_ITS_DRAFT}` : detail;
  return { key, label, value, unit: '', detail: said, stale: false, word: true };
}

/**
 * A live gap in seconds under `label`, the direction in words about the
 * thing the label names — #255, and since #783 the room's chosen rider too.
 */
function timeGap(key: string, label: string, gap: PacerGap): HudReading {
  const chase = { gap };
  const seconds = chase.gap.seconds;
  if (seconds === undefined) {
    // A stationary rider is closing no gap at all, and any number here would be
    // a lie about a division by zero — `pacer/gap.ts` says so where it returns
    // `undefined`, and rendering it as a nought is exactly what that guards
    // against.
    return { key, label, value: NO_READING, unit: '', stale: false };
  }
  // Signed, and the sign is carried in the word rather than in a minus sign: a
  // minus sign is one glyph wide at arm's length and is the first thing lost.
  const magnitude = Math.abs(seconds).toFixed(0);
  if (Number(magnitude) === 0) {
    // ⚠️ Judged on the **rounded** magnitude rather than on the raw one. A gap
    // of four tenths of a second rounds to `0`, and `0 s ahead of you` claims a
    // direction the displayed number does not support — while the true
    // direction could be either. `pacer/gap.ts` §`botIsAhead` makes the same
    // argument for the exactly-level case and says a HUD should render it as
    // level; this is that, widened to everything that displays as nought.
    return { key, label, value: LEVEL, unit: '', stale: false };
  }
  return {
    key,
    label,
    value: magnitude,
    unit: 's',
    // Positive is the chased rider ahead — see this function's header, which is
    // the whole of #255's first defect.
    detail: seconds > 0 ? 'ahead of you' : 'behind you',
    stale: false,
  };
}

/** What the gap field reads when the rounded gap is nought in either direction. */
const LEVEL = 'Level';

/**
 * A live chased rider's gap as its HUD field writes it, value and unit — `3 s`,
 * `Level`, or the dash — for the marker at the frame's edge that points to a
 * pacer or a ghost out of view (#2755, `off-screen-marker.ts`). The same
 * {@link timeGap}, so the edge and the HUD cannot disagree. `undefined` once
 * the race against the attempt is settled (#259): the field shows a result
 * then, and there is no gap to carry.
 */
export function chasedGapText(chase: ChasedGap): string | undefined {
  if (chase.outcome !== undefined) return undefined;
  const reading = timeGap('', '', chase.gap);
  return reading.unit === '' ? reading.value : `${reading.value} ${reading.unit}`;
}

/**
 * What the field says once the race against the attempt is settled — #259.
 *
 * ⚠️ **A word where the number was, and that is the point rather than a
 * consequence.** #94 asks for a screen that is glanceable rather than readable,
 * and a rider glancing at a number cannot tell a live gap from a dead one. The
 * outcome is the only thing left to say, so it takes the slot the number had.
 *
 * ⚠️ **The subject is still the thing the label names**, exactly as
 * {@link gapReading}'s header requires of the live phrasings: `Your best,
 * Beaten by you` and `Your best, Finished ahead of you` are both statements
 * about the attempt, not about the rider, so there is no reading of either in
 * which the wrong person won. `by you` is redundant on the eye and is not
 * redundant in the ear — a screen reader announcing *"Your best, Beaten"* alone
 * leaves who did the beating to inference, and #255 is what inference costs on
 * this panel.
 *
 * The three read nothing like each other, which is #259's second acceptance
 * criterion: a rider who beat their best and one who did not must not see the
 * same field.
 */
const SETTLED: Readonly<Record<GhostOutcome, { value: string; detail: string }>> = {
  beaten: { value: 'Beaten', detail: 'by you' },
  level: { value: 'Matched', detail: 'by you' },
  'not-beaten': { value: 'Finished', detail: 'ahead of you' },
};

/** How many decimals the distance still to ride is counted down to. */
const REMAINING_DECIMALS = 2;

/**
 * From this many kilometres (or miles) to go, the countdown drops to
 * `LONG_REMAINING_DECIMALS` — #2130, the owner's ruling of 2026-11-06.
 */
const LONG_REMAINING_FROM = 100;

/**
 * One decimal on a long route: `139.82 km` filled its track on a tablet and
 * `km` wrapped under it, and the ten-metre digit #94 keeps is for the last
 * kilometres, not the first hundred.
 */
const LONG_REMAINING_DECIMALS = 1;

/**
 * The distance still to ride: two decimals below 100 km (or 100 mi) and one
 * from there up, so `139.8 km` is no wider than `99.99 km`. The test is on the
 * number as it would be SHOWN at two decimals, so `99.996` is `100.0` and never
 * `100.00`.
 */
function remainingDistance(remaining: Metres, units: UnitSystem): Measurement {
  const fine = formatDistance(remaining, units, REMAINING_DECIMALS);
  return Number(fine.value) < LONG_REMAINING_FROM
    ? fine
    : formatDistance(remaining, units, LONG_REMAINING_DECIMALS);
}

/**
 * How many decimals the wind is shown to: **none**.
 *
 * A precision argument rather than a unit one, in `units/format.ts`'s own
 * words. Two reasons, and neither is about width:
 *
 * - The number a rider typed was a round one, and what this field shows is
 *   that number with a cosine applied. A tenth of a km/h of headwind is a
 *   digit nobody chose and nobody can feel.
 * - It moves continuously as the road bends, which no other field on this
 *   panel does except the gradient. A last digit that flickers on a
 *   bar-mounted phone is the opposite of #94's *"glanceable, not readable"*,
 *   and the gradient's own single decimal is the same judgement one step less
 *   far along.
 */
const WIND_DECIMALS = 0;

/**
 * What the wind is doing to the rider, or nothing at all — #335.
 *
 * ## Why this reads the state rather than resolving the wind itself
 *
 * `simulation.ts` §`GameState.headwindMetresPerSecond` is the **same number
 * the physics was advanced with**, resolved once per step against the heading
 * at the rider's own distance. This file could import `headwindOnRoute` and
 * the profile is right there in {@link HudInput} — which is exactly the
 * separately-computed value #94's third criterion forbids, and it would drift
 * the moment the two disagreed about which distance to ask at.
 *
 * ## Why still air shows nothing rather than a nought
 *
 * #335's third criterion, and it is the {@link NO_READING} argument one step
 * further on. This panel already distinguishes *a real zero* from *a sensor
 * that dropped*; **"no wind was set" is neither of those**. A rider who chose
 * still air and is shown `0 km/h` under a `Wind` label has been told something
 * about the air rather than about their own choice, and a rider who chose a
 * wind and sees the same thing cannot tell the two apart. So the field is
 * absent, which is a state the panel already has a precedent for in
 * `GameState.bot`: a choice made on the picker that the HUD can see.
 *
 * ⚠️ **And that is safe only because the choice cannot change mid-ride.** A
 * field that appeared and disappeared while a rider was riding would move
 * every field after it, which is the failure the fixed order exists to
 * prevent. `simulation.ts` §`SimulationSetup.wind` is where the decision is
 * recorded, and it is the declaration that would have to change for this to
 * stop holding.
 *
 * ## Why the tangential component and not the wind the rider typed
 *
 * The rider typed a vector; what they *feel* is its component along the road,
 * and that is the number that explains why the same power is worth five fewer
 * km/h than it was a mile ago. `route/wind.ts` computes it every step for the
 * physics; showing anything else here would be a second, easier number that
 * did not answer the question the field exists for.
 */
function windReading(state: GameState, units: UnitSystem): readonly HudReading[] {
  const headwind = state.headwindMetresPerSecond;
  if (headwind === undefined) {
    return [];
  }
  // The magnitude, with the direction carried in the word below it — the shape
  // `gapReading` settled on, and for its reason: a minus sign is one glyph wide
  // at arm's length and is the first thing lost.
  const measurement = formatSpeed(metresPerSecond(Math.abs(headwind)), units, WIND_DECIMALS);
  return [
    {
      key: 'wind',
      label: 'Wind',
      value: measurement.value,
      unit: measurement.unit,
      // ⚠️ Judged on the **rounded** magnitude, exactly as `gapReading`'s
      // `LEVEL` branch is. A headwind of two tenths of a km/h displays as `0`,
      // and `0 km/h headwind` claims a direction the digits do not support
      // while the true direction could be either. At that magnitude the wind
      // is across the rider, which is a thing worth saying and is why this is
      // a third word rather than a dash.
      detail: windWord(headwind, measurement.value),
      // Never stale: the wind is a choice and a computation, not a sensor, so
      // it cannot drop out — the same argument the speed and gradient fields
      // carry at their call site.
      stale: false,
    },
  ];
}

/**
 * What the wind is called: the words a rider already has for it.
 *
 * A forecast and a club run both use these three, so nothing has to be learned
 * from the screen. They go in {@link HudReading.detail} rather than in the
 * value so that the big number stays a number (#255).
 *
 * @param headwind - the signed tangential component, in metres per second.
 * @param shown - the magnitude as it will actually be **displayed**, which is
 * what the crosswind branch is judged on. @see windReading
 */
function windWord(headwind: number, shown: string): string {
  if (Number(shown) === 0) {
    return 'crosswind';
  }
  return headwind > 0 ? 'headwind' : 'tailwind';
}

/**
 * A field whose value and unit were produced together by `units/format.ts`.
 *
 * Never stale, because everything that goes through it comes from the
 * simulation rather than from a sensor — see the comment at the call site.
 */
function measured(key: string, label: string, measurement: Measurement): HudReading {
  return { key, label, value: measurement.value, unit: measurement.unit, stale: false };
}

function reading(
  key: string,
  label: string,
  value: number | undefined,
  unit: string,
  live: boolean,
  decimals: number,
  paired = true,
): HudReading {
  if (!live || value === undefined || !Number.isFinite(value)) {
    // ⚠️ `stale` requires BOTH: not live **and** something paired to have gone
    // quiet. A channel with nothing paired shows a dash and says nothing — see
    // `SensorReading.paired`.
    return { key, label, value: NO_READING, unit, stale: paired && !live };
  }
  return { key, label, value: value.toFixed(decimals), unit, stale: false };
}

/**
 * Everything the elevation strip shows, from one number — #287.
 *
 * ⚠️ **One value, formatted three times.** #94's third criterion is *"a test
 * asserts the marker tracks the physics position rather than a
 * separately-computed value that can drift"*, and the marker is no longer the
 * only thing on that strip: the sentence beside it and the picture's accessible
 * name say the same thing in words. Three call sites computing their own
 * percentage is the drift that criterion forbids, arrived at from the side, so
 * all three come out of {@link profileReading} together.
 */
export interface ProfileReading {
  /**
   * Where the rider is along the profile, as a fraction from 0 to 1.
   *
   * ⚠️ **Wrapped on a loop and clamped otherwise**, which is
   * `plan.ts` §`planProgress` — the same function the plan view's mark is placed
   * by, rather than a second one with the same job. This used to be clamped
   * unconditionally, and #287 is what that cost: a rider's odometer keeps
   * counting past `totalDistance` while a loop's geometry wraps, so from the
   * first crossing of the line the strip read 1 and stayed there for lap two,
   * lap three and lap ten.
   */
  readonly position: number;
  /** The sentence under the strip. A rider reads this one. */
  readonly text: string;
  /** The picture's accessible name. A screen reader reads this one. */
  readonly label: string;
}

/**
 * The elevation strip's reading for a ride state.
 *
 * ⚠️ **The lap is what makes the wrapped fraction readable, and it is only
 * offered for a loop.** `25% complete` on lap two would be a worse lie than the
 * one it replaces — the rider has ridden further than the route is long. So a
 * loop reads `25% of lap 2`, and a point-to-point route reads `100% complete`
 * past its end exactly as it did before, because there the rider really has
 * finished. `plan.ts` §`planLap` is where "which lap" is decided, and it returns
 * nothing at all for a route that is not a loop.
 *
 * ⚠️ **The lap's TIME is said here too, and not in a field of its own — #1312,
 * measured rather than chosen.** As an eighth secondary field it put the
 * secondary panel over the rider at 736×360 on the widest ride a picker can
 * start (a pacer, a ghost, a wind and a loop — in the pinned Chromium on a
 * Mac, with the ride harness's `?lap=ended` fixture, the panel was 182 px
 * tall there): the layout has no row left to give. This sentence already
 * said which lap the rider is on, so the lap's time joins the lap's number:
 * `25% of lap 2 · 4:12`. It costs no cell, and it is where a rider already
 * looks to see how far round they are. The time is the RECORDER's
 * ({@link HudInput.lapSeconds}), `m:ss` as every duration read once is
 * (`format.ts` §`DurationHours`); with nothing recording there is no lap
 * time, and the sentence is the one it always was.
 *
 * ⚠️ **An open-ended ride states no share of anything — #3056.** Its profile
 * is only the rolling view of the road held round the rider
 * ({@link HudInput.openEnded}), and a new view replaces it every 2–3 km, so
 * `16% complete` and then `38% complete` on a ride with no end were the
 * rider's place in a view, read aloud as progress. The marker still stands at
 * that place, which is true of the picture it is drawn on; the words say only
 * that the road is open.
 *
 * @param lapSeconds {@link HudInput.lapSeconds}.
 * @param openEnded {@link HudInput.openEnded}.
 */
export function profileReading(
  state: GameState,
  profile: RouteProfile,
  lapSeconds?: number,
  openEnded?: boolean,
): ProfileReading {
  const distance = state.ride.distance as number;
  const position = planProgress(profile, distance);
  if (openEnded === true) {
    return { position, text: 'Open road', label: 'Road profile, open road' };
  }
  const lap = planLap(profile, distance);
  const percent = String(Math.round(position * 100));
  // One phrase, so the sentence and the accessible name cannot describe
  // different rides. `per cent` is spelled out in the label because a screen
  // reader announcing `%` is the one place the two audiences differ.
  const where = lap === undefined ? 'complete' : `of lap ${String(lap)}`;
  const time =
    lap === undefined || lapSeconds === undefined || !Number.isFinite(lapSeconds)
      ? undefined
      : formatDuration(lapSeconds);
  return {
    position,
    text: `${percent}% ${where}${time === undefined ? '' : ` · ${time}`}`,
    label: `Route profile, ${percent} per cent ${where}${
      time === undefined ? '' : `, lap time ${time}`
    }`,
  };
}

/** The gap input for a chased rider, so a caller need not assemble it. @see pacerGap */
export function gapAgainst(state: GameState, theirDistance: number): GapInput {
  return {
    botDistance: theirDistance as GapInput['botDistance'],
    riderDistance: state.ride.distance,
    // The rider's own speed, which answers "at this pace, how long until I am
    // where they are" — `pacer/gap.ts` records why that is the natural choice.
    referenceSpeed: state.ride.speed,
  };
}

/**
 * What the trainer is being asked to do — the line #373 moved into the HUD.
 *
 * ## Why this is a sentence and not a tenth field
 *
 * It was `GameView`'s own `<p>` **below** the panel until #373, where it was
 * the only rider-visible evidence that a gradient is reaching the trainer —
 * `docs/validation/0002-android-shell-and-game.md` Part L is built around
 * reading it — and in **landscape on a tablet it was off the bottom of the
 * viewport with no indication it existed**. A rider running that procedure on a
 * handlebar-mounted phone could not perform the step.
 *
 * #373 asks for the placement to be decided deliberately, so: it belongs **in**
 * the HUD, and **not** in {@link hudReadings}. The grid is a glance table where
 * a field is found by POSITION rather than by reading, and three things follow
 * from that:
 *
 * - A conditional tenth field would move the wind field (#335) depending on
 *   whether a trainer happened to be connected, which is exactly what the
 *   fixed-length list exists to prevent.
 * - This is a verb and two quantities, not a magnitude. `2.5 rem` in a track
 *   whose `7rem` is a floor rather than an `auto` is #259's overflow defect
 *   with a longer string in it.
 * - A rider does not glance at it. They read it once, while checking that the
 *   hills are real.
 *
 * So it is a row of the panel the controls are in, immediately above them —
 * which ties its reachability to a control that must already be reachable
 * rather than to a rule of its own.
 *
 * ## ⚠️ #373 did NOT make this line visible in landscape, and said it had
 *
 * A reviewer who remembers this note ending at the paragraph above is reading
 * the old file, and would reasonably conclude landscape was solved. It was
 * not. #373 was right about where the line BELONGS and did nothing about why
 * it could not be seen: the panel it moved into was itself 572 px tall under a
 * canvas, in a 390 px viewport (#419), so the line went from lost below the
 * panel to lost at the bottom of it. The owner's tablet, in landscape on
 * 2026-09-20, showed exactly that (#422): *Pause*, *End ride* and this line all
 * below the fold.
 *
 * The premise above — *"a control that must already be reachable"* — was the
 * part that was false. It became true in #423: while a ride runs the world is
 * full-bleed, the HUD is laid over it, and this line shares a panel with
 * *Pause* and *End ride* that is pinned to a corner of the stage.
 * `browser/ride.browser.spec.ts` measures all three on screen with no
 * scrolling, at a phone in both orientations and at a landscape tablet, with a
 * control that takes the stage away and requires them to fall below the fold
 * again.
 *
 * ⚠️ **`simulating`, not `holding`.** `game/gradient.ts`
 * §`GradientSessionState.asked` is explicit that the two are different claims:
 * `setSimulationParameters` resolves on the machine's indication, so the value
 * here did land, but the screen would be about a second ahead of the trainer if
 * it said so.
 *
 * ⚠️ **The count is the half that catches #362**, where a gradient was computed
 * and never sent. A percentage with `(0 sent)` beside it is the defect.
 */
export type TrainerLine =
  | {
      /** The gradient last asked for, as a signed percentage. */
      readonly gradePercent: number;
      /** How many writes have been attempted. */
      readonly writes: number;
    }
  /**
   * A running workout's heart-rate hold, in its short line (#1240,
   * `workout/hold-text.ts` §`holdHudLine`). A workout owns the trainer, so
   * the game is not simulating and the line's place is free.
   */
  | { readonly hold: string };

/** {@link TrainerLine} as the one sentence the HUD renders. */
export function trainerLine(line: TrainerLine): string {
  if ('hold' in line) {
    return line.hold;
  }
  return `Trainer: simulating ${line.gradePercent.toFixed(1)}% (${String(line.writes)} sent)`;
}
