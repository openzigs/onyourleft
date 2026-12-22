// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The page the HUD half of the browser gate drives — #266.
 *
 * It renders the **real** `game/hud/HudPanel.tsx`, through the **real**
 * `game/hud/fields.ts`, under the **real** `design/theme.css`, on the **real**
 * stage `GameView` gives it. Nothing here is a stand-in, for the reason
 * `harness.ts` and `game-harness.ts` both give: a layout measured against a
 * stylesheet of the harness's own would be a measurement of the harness.
 *
 * ## ⚠️ The ancestor chain changed in #423, and this page changed with it
 *
 * A reviewer who remembers `oyl-shell` → `oyl-main` → `oyl-game` here is
 * reading the old file. That chain was what bounded the panel's width — the
 * shell's reading measure — and it bounds nothing any more: while a ride runs
 * the HUD is laid over a stage that is `position: fixed; inset: 0`, so its
 * containing block is the VIEWPORT, whatever is above it in the document. Left
 * as it was, this page would have gone on measuring the stacked layout a rider
 * now only gets at 320×256, at a phone's width, and passing.
 *
 * So each panel is rendered on a stage of its own. ⚠️ **One thing about those
 * stages is this file's and not the product's**: `position: relative` and a
 * height of `100vh`, inline, where the product has `position: fixed`. Six fixed
 * stages would be six panels on top of one another. What the override keeps is
 * the only thing the HUD's layout reads — a containing block the size of the
 * viewport — and `ride.browser.spec.ts` measures the product's own fixed stage,
 * through the real `GameView`, so the substitution is not the only evidence.
 *
 * ## What it exists to catch, and why no other gate can
 *
 * `theme.css` sets a HUD value at 2.5 rem inside
 * `grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr))`. The `7rem` is a
 * **floor** rather than an `auto`, so the track never grows to fit its content,
 * and a single word has no break opportunity — so a word wider than the track
 * spills sideways over the field beside it and lands on that field's number.
 *
 * That shipped, and passed every gate this repository has:
 *
 * - `test:a11y` renders the panel into **jsdom**, which performs no layout and
 *   resolves no custom property (docs/agents/accessibility.md §4e). It cannot measure a pixel.
 * - `hud-value-size.test.ts` reads `theme.css` as a **file** and compares type
 *   sizes against constants copied out of a measurement somebody took by hand.
 *   That is a comparison against a previous reading, not against a browser.
 * - the browser gate had a map page and a renderer page and **no HUD page**.
 *
 * So the one thing this page adds to the repository is a **real Chromium doing
 * real layout over the shipping stylesheet**, read back from the browser rather
 * than computed here.
 *
 * ## The control panels, and why a green run would otherwise mean nothing
 *
 * ⚠️ Every panel is rendered **twice**. In the second copy the fields whose
 * value is a word have `oyl-hud__value--word` stripped off **and are moved into
 * the primary list**, so the same words are laid out at `.oyl-hud__value`'s
 * 2.5 rem in a track about 7 rem wide — which is what the HUD looked like
 * before #259.
 *
 * ⚠️ **The move is new in #423, and stripping the class alone stopped being a
 * control.** Every value that can be a word is a gap, and every gap is a
 * secondary reading now, set at 1.5 rem: without #259's rule `Matched` is 91 px
 * in a track that is 93 px or more at every viewport measured here. It would
 * spill only at the 5.5 rem floor, by under three pixels, in one word — which
 * is a control that goes green on a font with slightly narrower glyphs, and CI
 * is not this machine. `hud-value-size.test.ts` holds that case by arithmetic
 * at the floor. What THIS control is for is proving the apparatus can see an
 * overflow at all, so it reproduces the overflow #259 was actually filed on,
 * with a third of the word's width to spare.
 *
 * It is here because the obvious version of this gate cannot fail. A harness
 * that gave the panel a 1200 px container would find no overflow anywhere, and
 * a `scrollWidth <= clientWidth` assertion over it would be green forever while
 * measuring nothing. The control is the other half of the measurement: the spec
 * requires it to **overflow** in landscape, which is what says the apparatus can
 * see an overflow at all. A container too wide, a stylesheet that
 * did not load, a panel that rendered nothing — all three turn the control
 * green, and a green control is a red build.
 *
 * ⚠️ The class is stripped in the DOM rather than overridden in a stylesheet of
 * this page's own, deliberately: an override would have to name `2.5rem`, and
 * would then go on claiming to be "the size without the rule" after somebody
 * changed the size with the rule. Removing the class asks the shipping
 * stylesheet the question instead.
 *
 * ## The ninth field, and why it is here at its widest — #335
 *
 * The wind reading is the first field added to this panel since the gate
 * existed, and #335's own sketch says a ninth field *"is a layout change that
 * gate will have an opinion about"*. It is a magnitude and a unit like the
 * speed beside it, so it carries no `oyl-hud__value--word` and the control
 * panels are unaffected — but its **widest** value is one a rider can reach by
 * typing, which is why {@link STATE} carries the bound rather than an ordinary
 * breeze. @see the comment there.
 *
 * ## The live region — #401
 *
 * ⚠️ **The fast suite cannot see the one thing most likely to make the whole
 * announcement epic say nothing.** jsdom loads no stylesheet (docs/agents/accessibility.md §4e),
 * and no live region announces while it is hidden (Roselli, 2026-01-14) — so
 * a region that `display: none` reached from a stylesheet, a media query or a
 * utility class would pass every `.a11y.test` there is while the rider heard
 * nothing. So every shipping panel here now carries a POPULATED region (the
 * longest sentence the announcer can say, {@link ANNOUNCEMENT}), and three more
 * stages exist for it alone:
 *
 * - `empty` and `populated` — the same HUD with the region blank and full, so
 *   the spec can require every value to sit at the SAME place in both: a region
 *   that took up space would move something, and "no value overflows" alone
 *   would not notice a value pushed down intact;
 * - `hidden-control` — the populated HUD with `display: none` put on its region
 *   after the render, which the spec REQUIRES to be reported hidden. Without it
 *   a stylesheet that failed to load, a region that rendered nothing and a
 *   correct page would all read "not hidden" alike.
 *
 * ⚠️ **None of this is a screen reader.** Playwright's Chromium announces
 * nothing; what this establishes is that the region is not hidden, not clipped
 * to nothing, and moves nothing. Whether TalkBack SPEAKS it is
 * `docs/validation/0003-screen-reader-and-assistive-technology.md` Part B, and
 * its tables are empty.
 *
 * ## What this page does NOT prove
 *
 * That the HUD looks right. There is no reference image and ADR 0009 forbids
 * deriving one from another product. This is a **layout** check and nothing
 * more: it says no value spills out of its grid track at a phone's width. It
 * says nothing about colour (`contrast.a11y.test.ts` owns that), nothing about
 * the scene behind it, and nothing about a real phone — a 390 px viewport in a
 * headless Chromium is not a handlebar in the rain.
 */

import { StrictMode, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  gradeAt,
  kilocalories,
  kilograms,
  metres,
  metresPerSecond,
  pacerGap,
  routeProfile,
  seconds,
  watts,
  MAXIMUM_WIND_SPEED_METRES_PER_SECOND,
  type RoutePoint,
  type RouteProfile,
  type TimeInZones,
} from '@onyourleft/domain';

import {
  recordDelivery,
  recordMiss,
  roundTally,
  startRound,
  type Round,
} from '../src/game/delivery/round';
import type { GhostOutcome } from '../src/game/ghost-outcome';
import type { ChasedGap, ShownPower } from '../src/game/hud/fields';
import { HudPanel } from '../src/game/hud/HudPanel';
import {
  DEFAULT_HUD_LAYOUT,
  type HudLayoutPreference,
} from '../src/game/hud/hud-layout-preference';
import { RIDER_MARK_MINIMUM_PIXELS } from '../src/game/hud/plan';
import { SoundControls } from '../src/game/SoundControls';
import type { GameState } from '../src/game/simulation';
import type { RideTotals } from '../src/recording/totals';

// The shipping stylesheet, which is the whole point — see this file's header.
import '../src/design/theme.css';
import '../src/design/tailwind.css';
import { writeRideChrome } from '../src/game/hud/ride-chrome-preference';

/** One measured value element. Serialisable, so it survives `page.evaluate`. */
export interface ValueMeasurement {
  /** Which panel it came from — the outcome, and whether this is the control copy. */
  readonly panel: string;
  readonly control: boolean;
  /** The field's label, so a failure names the field a rider would be looking at. */
  readonly label: string;
  /** Everything inside the value element, whitespace-collapsed. */
  readonly text: string;
  /** Whether the element still carries `oyl-hud__value--word`. */
  readonly word: boolean;
  /**
   * The element's content box, and the width of what is laid out inside it.
   *
   * All four read off the browser, none computed here. `clientWidth` and
   * `scrollWidth` are integers; `boxWidth` is the same box unrounded, which is
   * what `contentWidth` has to be compared against — a track of 117.9 px
   * reports a `clientWidth` of 118, and comparing a fractional content width
   * against a rounded box is how a half-pixel becomes a red build.
   *
   * `hud.browser.spec.ts` §"Which measurement decides" says which of the two
   * comparisons the gate rests on, and what each one alone would miss.
   */
  readonly clientWidth: number;
  readonly scrollWidth: number;
  readonly boxWidth: number;
  readonly contentWidth: number;
  /** The grid track the field sits in — the width the value has to fit. */
  readonly trackWidth: number;
}

/**
 * The plan view's box, and the box of the road drawn inside it — #285.
 *
 * ⚠️ **Only a browser can answer either.** The panel's height comes from
 * `theme.css` (5 rem; 8 rem on a landscape tablet, #2070) inside `.oyl-hud`'s
 * flex column, and the road's box comes from `preserveAspectRatio` resolving a
 * 100×100 viewBox into that. jsdom
 * performs no layout and lays out no SVG at all, so both are zero there and the
 * jsdom suite cannot tell a drawn route from a collapsed one.
 */
export interface PlanMeasurement {
  /** The `<svg>`'s own border box. */
  readonly width: number;
  readonly height: number;
  /** The union of the drawn road's boxes, in the same screen pixels. */
  readonly roadWidth: number;
  readonly roadHeight: number;
  /** How many `<path>` elements the road was drawn as. */
  readonly roads: number;
  /**
   * #2070 — the rider's mark as the engine drew it: the disc's own box, which
   * for an SVG shape is its geometry and leaves the ring out.
   */
  readonly mark: { readonly width: number; readonly height: number } | undefined;
  /** #2070 — `plan.ts` §RIDER_MARK_MINIMUM_PIXELS, published so the spec need not mirror it. */
  readonly minimumMarkPixels: number;
  /** #2070 — each line of the road as `getComputedStyle` reports it (the specified stroke width and dash array, not a raster measurement under non-scaling-stroke), by which part it is. A cascade check: it catches a CSS override. */
  readonly lines: readonly {
    readonly part: string;
    readonly strokeWidth: string;
    readonly dash: string;
    readonly stroke: string;
  }[];
}

/**
 * One announcement region, read off the browser — #401.
 *
 * Every field is what the ENGINE resolved, not what the source says: the
 * computed `display`, the attributes as they are on the node, and the box.
 */
export interface RegionMeasurement {
  /** Which stage it sits on — see the header's "The live region". */
  readonly stage: string;
  readonly text: string;
  readonly role: string | null;
  readonly display: string;
  readonly visibility: string;
  readonly hiddenAttribute: boolean;
  readonly ariaHidden: string | null;
  /** Whether any ANCESTOR is `display: none`, `hidden` or `aria-hidden`. */
  readonly ancestorHides: boolean;
  /** `getClientRects().length` — zero for an element that generates no box at all. */
  readonly boxes: number;
  readonly width: number;
  readonly height: number;
  /** The computed `clip-path`, which is what keeps a present box out of sight. */
  readonly clipPath: string;
}

/** How far one value moved between the `empty` and `populated` stages. */
export interface Displacement {
  readonly label: string;
  readonly dx: number;
  readonly dy: number;
  readonly dw: number;
  readonly dh: number;
}

/**
 * One of #400's sound controls, on the `sound` stage — #401's size criterion.
 *
 * Measured three ways, for #316's reason: the shipped box (what a thumb lands
 * on), the declaration (what stops the size being emergent), and the box with
 * the floor stripped (which says whether the floor is what holds it).
 */
export interface SoundControlMeasurement {
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly minWidth: number;
  readonly minHeight: number;
  readonly unflooredWidth: number;
  readonly unflooredHeight: number;
  /** What `min-height` read after it was stripped — `0px`, or the strip failed. */
  readonly neutralised: string;
  /** Whether the whole box is inside the stage, i.e. on screen with no scrolling. */
  readonly onStage: boolean;
  /** Whether the box overlaps any OTHER panel of the HUD. */
  readonly overlapsAPanel: boolean;
}

/**
 * The draft field and its gauge, on one draft stage — #787 (#327's criterion
 * that the indicator's layout is measured in the browser gate at every ride
 * viewport). Every box is the browser's, relative to nothing: compared only
 * with each other.
 */
export interface DraftMeasurement {
  /** The room's draft the stage was rendered with, in percent. */
  readonly draft: number;
  readonly field: Box | undefined;
  readonly gauge: Box | undefined;
  readonly fill: Box | undefined;
  /** The heavier full-scale end. */
  readonly full: Box | undefined;
  /** The secondary panel the field sits in. */
  readonly panel: Box | undefined;
  /** Whether the draft field's value spills out of its box, by #266's measure. */
  readonly valueOverflows: boolean;
  /** #2426: whether this stage is in the draft (carries the shelter mark and outline). */
  readonly sheltered: boolean;
  /** #2426: the field's computed outline, as the browser resolved it. */
  readonly outline: { readonly style: string; readonly width: number; readonly offset: number };
  /** #2426: every child of the field (label, number, line, gauge), by class. */
  readonly parts: readonly Box[];
  /** Every OTHER field's box on the stage, by label. */
  readonly others: readonly { readonly label: string; readonly box: Box }[];
  /** The part of the stage a rider sees with no scrolling. */
  readonly screen: Box;
}

/**
 * A Delivery round's two readings, on one Delivery stage — #1812 — and the
 * secondary panel they sit in. The `none` stage is the same ride with no
 * round, measured so the round's panel can be compared with it.
 */
export interface DeliveryMeasurement {
  /** `none`, `start` or `end`: see {@link DELIVERY_STAGES}. */
  readonly stage: string;
  /** The secondary panel. */
  readonly panel: Box | undefined;
  /** The round's fields, by label, with whether each value spills out of its box. */
  readonly fields: readonly {
    readonly label: string;
    readonly box: Box;
    readonly valueOverflows: boolean;
  }[];
  /** Every OTHER field's box on the stage, by label: laid out at no size when it gives way. */
  readonly others: readonly { readonly label: string; readonly box: Box }[];
  /** The ride's controls, `.oyl-hud__actions` (Pause / End ride): the panel and each control in it. */
  readonly actions: readonly { readonly label: string; readonly box: Box }[];
  /** The part of the stage a rider sees with no scrolling. */
  readonly screen: Box;
}

/** A box, serialisable. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

/** What the spec reads back. */
export interface HudMeasurement {
  readonly viewport: { readonly width: number; readonly height: number };
  /** How many columns the `auto-fit` grid resolved to at this width. */
  readonly columns: number;
  readonly values: readonly ValueMeasurement[];
  /** `undefined` when the panel has no plan view at all, which is a failure. */
  readonly plan: PlanMeasurement | undefined;
  /** #401: every announcement region on the page. */
  readonly regions: readonly RegionMeasurement[];
  /** #401: every value's movement between a blank region and a full one. */
  readonly displacement: readonly Displacement[];
  /** #400/#401: the mute and the volume, on the `sound` stage. */
  readonly sound: readonly SoundControlMeasurement[];
  /** #787: the draft field and its gauge, on each draft stage. */
  readonly draft: readonly DraftMeasurement[];
  /** #1812: a Delivery round's readings, on each Delivery stage. */
  readonly delivery: readonly DeliveryMeasurement[];
}

declare global {
  interface Window {
    /** Set once the panels are rendered AND the fonts are loaded. */
    __oylHudHarness?: { readonly ready: boolean; readonly errors: readonly string[] };
    /**
     * The measurement, taken **when it is called**.
     *
     * A function rather than a published object, because this gate's whole
     * subject is what happens at a given width: a value measured at load and
     * read after `setViewportSize` would be a measurement of the wrong layout,
     * reported as though it were the right one.
     */
    __oylHudMeasure?: () => HudMeasurement;
  }
}

/** #2514: a Delivery round's HUD as it was drawn before the game strip. */
const DELIVERY_EVERYTHING: HudLayoutPreference = { ...DEFAULT_HUD_LAYOUT, delivery: 'everything' };
const errors: string[] = [];

/**
 * A route about 40 km long with a rolling profile.
 *
 * Long enough that "To go" reads as a real number of kilometres rather than as
 * the two digits a short fixture would give — the field's width is part of what
 * is being measured, and a fixture chosen to be narrow would measure a HUD
 * nobody rides.
 */
function route(): RouteProfile {
  const points: RoutePoint[] = [];
  const spacing = 100;
  const count = 400;
  for (let index = 0; index <= count; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * spacing) / 111_320),
        degreesLongitude(-0.12),
      ),
      // A rolling route rather than a ramp, so the gradient at the rider's
      // position is a real number with a sign rather than a constant.
      elevation: altitudeMetres(60 + 40 * Math.sin((index / count) * 6 * Math.PI)),
    });
  }
  return routeProfile(points);
}

const PROFILE = route();

/** Where the rider is. Five kilometres in, so every field has something to say. */
const RIDDEN = metres(5_000);

/**
 * The ride, mid-ride and with every channel reporting.
 *
 * Ordinary values rather than extreme ones: a three-digit power, a speed with a
 * decimal, a two-decimal countdown — what the HUD shows for most of most rides.
 * Picking the widest number each field could ever hold would turn this gate
 * into an assertion about arithmetic nobody will see; picking a narrow one
 * would let a real overflow through.
 */
const STATE: GameState = {
  ride: { speed: metresPerSecond(12.5), distance: RIDDEN },
  elapsed: seconds(1_200),
  ridden: seconds(1_200),
  grade: gradeAt(PROFILE, RIDDEN),
  input: { power: watts(342), live: true },
  // ⚠️ **The one field here that is deliberately extreme, against the rule
  // stated above it** — #335. Every other value is an ordinary one because the
  // widest number a field could ever hold is arithmetic nobody will see; the
  // wind is different, because the widest one is a number a rider can *type*.
  // `MAXIMUM_WIND_SPEED_METRES_PER_SECOND` is the bound `route/wind.ts`
  // enforces, so this is the widest wind reading the product can ever produce
  // — 144 km/h, five glyphs where the speed beside it has four. Read from the
  // constant rather than written out, so the harness cannot drift from the
  // bound it is measuring.
  headwindMetresPerSecond: MAXIMUM_WIND_SPEED_METRES_PER_SECOND,
};

/**
 * #2420: power as \`GameView\` hands it to every ride — the 3 s average, the
 * default — so the field is measured under the term a rider reads,
 * *Power (3 s)*. The average is the state's own reading, so no number here
 * changes.
 */
const SHOWN_POWER: ShownPower = { view: 'average', average: STATE.input.power };

/** The bot, up the road — a live gap, which is the field's other shape. */
const BOT_GAP: ChasedGap = {
  to: 'bot',
  gap: pacerGap({
    botDistance: metres(5_120),
    riderDistance: RIDDEN,
    referenceSpeed: metresPerSecond(12.5),
  }),
};

/**
 * The longest sentence the announcer says in a gradient ride — #401. The
 * region is clipped whatever it holds, so the length is not what is being
 * measured; it is here so that "the region moves nothing" is asserted with
 * something IN it, which is the layout a rider actually has.
 */
export const ANNOUNCEMENT = 'Power 1234 watts, under the 1500 watt target';

/** The three settled outcomes — the words #259 put in the slot a number had. */
const OUTCOMES: readonly GhostOutcome[] = ['beaten', 'level', 'not-beaten'];

function ghostChase(outcome: GhostOutcome): ChasedGap {
  return {
    to: 'ghost',
    gap: pacerGap({
      botDistance: metres(5_400),
      riderDistance: RIDDEN,
      referenceSpeed: metresPerSecond(12.5),
    }),
    outcome,
  };
}

/**
 * The panels, in the markup `AppShell` and `GameView` actually put them in.
 *
 * ⚠️ `oyl-shell` → `oyl-main` → `oyl-game` is not decoration. `.oyl-main`
 * carries `padding: var(--oyl-space-lg) var(--oyl-space-md)`, so it is what
 * decides how much width the HUD's grid has — and therefore how many columns
 * `auto-fit` resolves to and how wide a track is. A panel measured at the bare
 * viewport width would be measured in a container the product never gives it,
 * and the answer would be wrong in the direction that matters: narrower tracks,
 * failures a rider would never see.
 *
 * ⚠️ **And that is not hypothetical — it is where #266's own table came from.**
 * The issue records a 114 px track at 390 px, which is a grid 358 px wide: the
 * viewport less `.oyl-main`'s padding and **without** `.oyl-hud`'s own. Through
 * the real chain the grid is 326 px, `auto-fit` resolves to **two** columns
 * rather than three, and the track is **159 px** — in which all three words fit
 * even at 2.5 rem. So the portrait half of that table describes a container the
 * product does not build, and the orientation that actually broke is landscape,
 * where five columns give a 118 px track and `Matched` measures 151 px.
 * `hud.browser.spec.ts` §"Which orientation is the binding one" carries the
 * consequence for what the gate can claim.
 */
/**
 * A moving time of 9:59:59 on every panel — #1111. The widest figure a ride
 * under ten hours shows (`h:mm:ss` from the first second, tabular digits), so
 * "no value overflows its track" is measured with the new field at its widest.
 */
const MOVING_SECONDS = 9 * 3600 + 59 * 60 + 59;

/**
 * #2076: the ride so far on every panel, at the widest figures a ride under
 * ten hours plausibly reaches — `199.9 km`, `4850 m` and `425 W` — so where
 * the three are drawn they are measured at their widest. #2434: and the
 * calorie estimate's, `≈ 9999 kcal` (`ride-harness.tsx` §`RIDE_TOTALS`).
 */
const RIDE_TOTALS: RideTotals = {
  distance: metres(199_900),
  climbed: metres(4850),
  averagePower: watts(425),
  calories: { energy: kilocalories(9_999), basis: 'power' },
};

/**
 * #2077: a weight and a threshold of the rider's own, so W/kg and the zone
 * indicator are measured — 342 W over 72 kg is `4.8`, and over a 250 W
 * threshold zone 6, *Anaerobic*, the longest name but one — and some time in
 * each of the seven zones, so the bar is drawn whole.
 */
const RIDER_MASS = kilograms(72);
const THRESHOLD = watts(250);
const ZONE_TIME: TimeInZones = {
  perZone: [600, 1200, 900, 600, 300, 120, 30].map((spent) => seconds(spent)),
  covered: seconds(3750),
};

/**
 * The one piece of geometry here that is this file's — see the header.
 *
 * `position: relative` puts the stage in the flow, so six of them stack; the
 * height is the viewport's, which is what `inset: 0` gives the product's. The
 * HUD inside is `position: absolute; inset: 0` against this box exactly as it
 * is against the product's.
 */
const STAGE_IN_FLOW = { position: 'relative', inset: 'auto', height: '100vh' } as const;

function Harness(): JSX.Element {
  return (
    <div>
      {OUTCOMES.flatMap((outcome) =>
        [false, true].map((control) => (
          <section
            key={`${outcome}-${String(control)}`}
            // The product's own stage classes, so the product's own overlay
            // rules apply. @see STAGE_IN_FLOW
            className="oyl-game oyl-game--riding"
            style={STAGE_IN_FLOW}
            data-oyl-panel={outcome}
            data-oyl-control={control ? 'true' : 'false'}
          >
            <HudPanel
              profile={PROFILE}
              shownPower={SHOWN_POWER}
              state={STATE}
              cadence={{ value: 92, live: true }}
              heartRate={{ value: 168, live: true }}
              movingSeconds={MOVING_SECONDS}
              elapsedSeconds={MOVING_SECONDS}
              rideTotals={RIDE_TOTALS}
              riderMass={RIDER_MASS}
              thresholdPower={THRESHOLD}
              powerZoneTime={ZONE_TIME}
              chases={[BOT_GAP, ghostChase(outcome)]}
              paused={false}
              onPause={() => undefined}
              onEnd={() => undefined}
              announcement={ANNOUNCEMENT}
            />
          </section>
        )),
      )}
      {DRAFT_STAGES.map(({ draft, inDraft }) => (
        <section
          key={`draft-${String(draft)}-${String(inDraft)}`}
          className="oyl-game oyl-game--riding"
          style={STAGE_IN_FLOW}
          data-oyl-draft-stage={String(draft)}
          data-oyl-draft-sheltered={String(inDraft)}
        >
          <HudPanel
            profile={PROFILE}
            shownPower={SHOWN_POWER}
            state={STATE}
            cadence={{ value: 92, live: true }}
            heartRate={{ value: 168, live: true }}
            movingSeconds={MOVING_SECONDS}
            elapsedSeconds={MOVING_SECONDS}
            rideTotals={RIDE_TOTALS}
            riderMass={RIDER_MASS}
            thresholdPower={THRESHOLD}
            powerZoneTime={ZONE_TIME}
            chases={[]}
            paused={false}
            onPause={() => undefined}
            onEnd={() => undefined}
            announcement=""
            room={{ nearby: 12, draft, draftShown: true, inDraft }}
          />
        </section>
      ))}
      {DELIVERY_STAGES.map(({ stage, round, day }) => (
        <section
          key={`delivery-${stage}`}
          className="oyl-game oyl-game--riding"
          style={STAGE_IN_FLOW}
          data-oyl-delivery-stage={stage}
        >
          <HudPanel
            profile={PROFILE}
            shownPower={SHOWN_POWER}
            state={STATE}
            cadence={{ value: 92, live: true }}
            heartRate={{ value: 168, live: true }}
            movingSeconds={MOVING_SECONDS}
            elapsedSeconds={MOVING_SECONDS}
            rideTotals={RIDE_TOTALS}
            riderMass={RIDER_MASS}
            thresholdPower={THRESHOLD}
            powerZoneTime={ZONE_TIME}
            chases={[]}
            paused={false}
            onPause={() => undefined}
            onEnd={() => undefined}
            announcement=""
            // #2514: the round's fields beside every other reading, as #1812
            // measures them: the HUD drawn as Everything, not the game strip.
            layout={DELIVERY_EVERYTHING}
            delivery={
              round === undefined
                ? undefined
                : {
                    round,
                    week: { day, houses: 12, score: 0 },
                    score: roundTally(round).score,
                    // #2453: the next house, so the layout cases measure its field too;
                    // nearly over, inside its window (#2513), so they measure "Throw now,".
                    next: { side: 'right', metres: stage === 'end' ? 0 : 120 },
                  }
            }
          />
        </section>
      ))}
      {REGION_STAGES.map((stage) => (
        <section
          key={stage}
          className="oyl-game oyl-game--riding"
          style={STAGE_IN_FLOW}
          data-oyl-region-stage={stage}
        >
          <HudPanel
            profile={PROFILE}
            shownPower={SHOWN_POWER}
            state={STATE}
            cadence={{ value: 92, live: true }}
            heartRate={{ value: 168, live: true }}
            movingSeconds={MOVING_SECONDS}
            elapsedSeconds={MOVING_SECONDS}
            rideTotals={RIDE_TOTALS}
            riderMass={RIDER_MASS}
            thresholdPower={THRESHOLD}
            powerZoneTime={ZONE_TIME}
            chases={[BOT_GAP, ghostChase('level')]}
            paused={false}
            onPause={() => undefined}
            onEnd={() => undefined}
            announcement={stage === 'empty' ? '' : ANNOUNCEMENT}
            {...(stage === 'sound'
              ? {
                  sound: (
                    <SoundControls
                      preference={{
                        enabled: true,
                        volume: 0.5,
                        muted: false,
                        tone: false,
                        blockNotes: true,
                        countdown: true,
                      }}
                      onChange={() => undefined}
                    />
                  ),
                }
              : {})}
          />
        </section>
      ))}
    </div>
  );
}

/**
 * #787's draft stages: a room ride with the draft indicator on, at the
 * model's most (a full gauge, `hud/draft-scale.ts`) and part way. Their own
 * attribute, so no other measurement on this page counts them.
 */
const DRAFT_STAGES = [
  { draft: 59, inDraft: false },
  { draft: 20, inDraft: false },
  // #2426: in the draft, so the shelter mark, the outline and its words are laid out.
  { draft: 20, inDraft: true },
] as const;

/**
 * #1812's Delivery stages: a solo ride with nobody chased, so the pacer's
 * dashed field is on it, with no round (`none`, what the others are compared
 * with), with the largest round at its start (`12 left`, day 7), and with it
 * nearly over (`10 delivered, 2 missed`, a score of 10): the widest value and
 * the widest phrase each field can show. Nearly over, the next house is inside
 * its throw window, so *Next house* reads "Throw now," (#2513), its widest
 * value. Their own attribute, so no other
 * measurement on this page counts them.
 */
const DELIVERY_STAGES: readonly {
  readonly stage: string;
  readonly round: Round | undefined;
  readonly day: number;
}[] = [
  { stage: 'none', round: undefined, day: 1 },
  { stage: 'start', round: startRound(12), day: 7 },
  {
    stage: 'end',
    round: [10, 11].reduce(
      (round, position) => recordMiss(round, position),
      Array.from({ length: 10 }, (_, position) => position).reduce(
        (round, position) => recordDelivery(round, position),
        startRound(12),
      ),
    ),
    day: 7,
  },
];

/** The three region stages — see the header's "The live region". */
const REGION_STAGES = ['empty', 'populated', 'hidden-control', 'sound'] as const;

/**
 * Put `display: none` on the control stage's region, after the render — #401.
 *
 * In the DOM rather than through a prop, for {@link undoWordRule}'s reason:
 * `HudPanel` has no way to hide its region and must not grow one for a
 * harness. React never re-renders this page, so nothing puts it back.
 */
function hideControlRegion(root: ParentNode): void {
  const region = root.querySelector<HTMLElement>(
    '[data-oyl-region-stage="hidden-control"] [data-oyl-announcer="hud"]',
  );
  if (region === null) {
    throw new Error('hud harness: the hidden-control stage rendered no region');
  }
  region.style.display = 'none';
}

/**
 * Strip `oyl-hud__value--word` from every value in a control panel.
 *
 * After the render rather than through a prop, because the prop does not exist:
 * `HudPanel` decides the class from the reading, which is the wiring
 * `HudPanel.test.tsx` pins. A prop added so this page could ask for the old
 * behaviour would be shipping code shaped by a harness.
 */
function undoWordRule(root: ParentNode): void {
  for (const panel of root.querySelectorAll('[data-oyl-control="true"]')) {
    const primary = panel.querySelector('.oyl-hud__fields--primary');
    if (primary === null) {
      throw new Error('hud harness: a control panel rendered no primary list');
    }
    for (const value of panel.querySelectorAll('.oyl-hud__value--word')) {
      value.classList.remove('oyl-hud__value--word');
      // ⚠️ Into the primary list — see "The control panels" in the header for
      // why stripping the class is no longer enough on its own. React never
      // re-renders this page, so it never moves the node back.
      const field = value.closest('.oyl-hud__field');
      if (field !== null) {
        primary.append(field);
      }
    }
  }
}

/** Whitespace-collapsed text, so a failure message is readable. */
function textOf(element: Element): string {
  return (element.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * The width of what is laid out inside an element, from the browser's own boxes.
 *
 * A `Range` over the element's contents, whose bounding rectangle is the union
 * of the boxes the browser laid the content out into. A second, finer opinion
 * on `scrollWidth`, which is an integer and therefore blind to an overflow of
 * less than a pixel.
 *
 * ⚠️ The union includes the `oyl-hud__detail` phrase, which is `display: block`
 * and therefore exactly as wide as the content box — so this is never *less*
 * than the box, and "no overflow" reads as equality rather than as a smaller
 * number. Measured: 159.0 against a 159 px box with the words fitting, 151.0
 * against a 118 px box with them not.
 */
function contentWidth(element: Element): number {
  const range = document.createRange();
  range.selectNodeContents(element);
  return range.getBoundingClientRect().width;
}

function measure(): HudMeasurement {
  const values: ValueMeasurement[] = [];
  for (const panel of document.querySelectorAll('[data-oyl-panel]')) {
    const control = panel.getAttribute('data-oyl-control') === 'true';
    const name = panel.getAttribute('data-oyl-panel') ?? '';
    for (const field of panel.querySelectorAll('.oyl-hud__field')) {
      const value = field.querySelector('.oyl-hud__value');
      if (value === null) {
        continue;
      }
      // #2076: the ride so far, where a phone's overlay hides it by clip
      // (`theme.css` §"THE RIDE SO FAR"), is not a value laid out in a track:
      // a 1 px box overflows by construction. Where it is drawn it is measured.
      const box = field.getBoundingClientRect();
      const givesWay = ['oyl-hud__field--total', 'oyl-hud__field--effort'].some((name) =>
        field.classList.contains(name),
      );
      if (givesWay && box.width * box.height <= 1) {
        continue;
      }
      values.push({
        panel: name,
        control,
        label: textOf(field.querySelector('.oyl-hud__label') ?? field),
        text: textOf(value),
        word: value.classList.contains('oyl-hud__value--word'),
        clientWidth: value.clientWidth,
        scrollWidth: value.scrollWidth,
        boxWidth: value.getBoundingClientRect().width,
        contentWidth: contentWidth(value),
        trackWidth: field.clientWidth,
      });
    }
  }
  // Read off the resolved grid rather than counted from the fields: `auto-fit`
  // decides this, and counting the fields would report how many there are.
  // ⚠️ The SECONDARY list since #423: the primary one is three fixed tracks,
  // so its count says nothing about whether `auto-fit` resolved.
  const fields = document.querySelector('[data-oyl-control="false"] .oyl-hud__fields--secondary');
  const columns =
    fields === null
      ? 0
      : window.getComputedStyle(fields).gridTemplateColumns.split(/\s+/).filter(Boolean).length;
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    columns,
    values,
    plan: measurePlan(),
    regions: measureRegions(),
    displacement: measureDisplacement(),
    sound: measureSound(),
    draft: measureDraft(),
    delivery: measureDelivery(),
  };
}

function overlaps(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/** @see SoundControlMeasurement */
function measureSound(): SoundControlMeasurement[] {
  const stage = document.querySelector('[data-oyl-region-stage="sound"]');
  if (stage === null) return [];
  const bounds = stage.getBoundingClientRect();
  const panels = [...stage.querySelectorAll('.oyl-hud__panel')].filter(
    (panel) => !panel.classList.contains('oyl-hud__actions'),
  );
  const controls = [...stage.querySelectorAll<HTMLElement>('.oyl-sound button, .oyl-sound input')];
  return controls.map((control) => {
    const style = window.getComputedStyle(control);
    const box = control.getBoundingClientRect();
    const minWidth = Number.parseFloat(style.minWidth) || 0;
    const minHeight = Number.parseFloat(style.minHeight) || 0;
    const before = control.style.cssText;
    control.style.minHeight = '0px';
    control.style.minWidth = '0px';
    const stripped = control.getBoundingClientRect();
    const neutralised = window.getComputedStyle(control).minHeight;
    control.style.cssText = before;
    return {
      label:
        control.tagName === 'BUTTON'
          ? textOf(control)
          : textOf(control.closest('label') ?? control),
      width: box.width,
      height: box.height,
      minWidth,
      minHeight,
      unflooredWidth: stripped.width,
      unflooredHeight: stripped.height,
      neutralised,
      onStage:
        box.top >= bounds.top &&
        box.left >= bounds.left &&
        box.bottom <= bounds.top + window.innerHeight &&
        box.right <= bounds.left + window.innerWidth,
      overlapsAPanel: panels.some((panel) => overlaps(box, panel.getBoundingClientRect())),
    };
  });
}

/** Whether anything above `element` takes it out of the rendering or the tree. */
function ancestorHides(element: Element): boolean {
  for (let node = element.parentElement; node !== null; node = node.parentElement) {
    if (
      window.getComputedStyle(node).display === 'none' ||
      node.hasAttribute('hidden') ||
      node.getAttribute('aria-hidden') === 'true'
    ) {
      return true;
    }
  }
  return false;
}

/** Every HUD region on the page but #787's draft stages'. @see RegionMeasurement */
function measureRegions(): RegionMeasurement[] {
  const regions = [...document.querySelectorAll<HTMLElement>('[data-oyl-announcer="hud"]')];
  return regions
    .filter(
      (region) =>
        region.closest('[data-oyl-draft-stage]') === null &&
        region.closest('[data-oyl-delivery-stage]') === null,
    )
    .map((region) => {
      const style = window.getComputedStyle(region);
      const box = region.getBoundingClientRect();
      const stage =
        region.closest('[data-oyl-region-stage]')?.getAttribute('data-oyl-region-stage') ??
        `panel:${region.closest('[data-oyl-panel]')?.getAttribute('data-oyl-panel') ?? '?'}`;
      return {
        stage,
        text: textOf(region),
        role: region.getAttribute('role'),
        display: style.display,
        visibility: style.visibility,
        hiddenAttribute: region.hasAttribute('hidden'),
        ariaHidden: region.getAttribute('aria-hidden'),
        ancestorHides: ancestorHides(region),
        boxes: region.getClientRects().length,
        width: box.width,
        height: box.height,
        clipPath: style.clipPath,
      };
    });
}

function boxOf(element: Element | null | undefined): Box | undefined {
  if (element === null || element === undefined) return undefined;
  const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
  return { left, top, right, bottom, width, height };
}

/** @see DraftMeasurement */
function measureDraft(): DraftMeasurement[] {
  return [...document.querySelectorAll('[data-oyl-draft-stage]')].map((stage) => {
    const fields = [...stage.querySelectorAll('.oyl-hud__field')];
    const field = fields.find(
      (each) => textOf(each.querySelector('.oyl-hud__label') ?? each) === 'Draft',
    );
    const gauge = field?.querySelector('.oyl-hud__gauge');
    const value = field?.querySelector('.oyl-hud__value');
    const bounds = stage.getBoundingClientRect();
    return {
      draft: Number(stage.getAttribute('data-oyl-draft-stage')),
      sheltered: stage.getAttribute('data-oyl-draft-sheltered') === 'true',
      outline:
        field === undefined
          ? { style: '', width: 0, offset: 0 }
          : {
              style: getComputedStyle(field).outlineStyle,
              width: Number.parseFloat(getComputedStyle(field).outlineWidth),
              offset: Number.parseFloat(getComputedStyle(field).outlineOffset),
            },
      parts: [...(field?.querySelectorAll('dt, dd, .oyl-hud__detail, .oyl-hud__gauge') ?? [])].map(
        (each) => boxOf(each) as Box,
      ),
      field: boxOf(field),
      gauge: boxOf(gauge),
      fill: boxOf(gauge?.querySelector('.oyl-hud__gauge-fill')),
      full: boxOf(gauge?.querySelector('.oyl-hud__gauge-full')),
      panel: boxOf(field?.closest('.oyl-hud__panel')),
      valueOverflows:
        value === undefined || value === null ? true : value.scrollWidth > value.clientWidth,
      others: fields
        .filter((each) => each !== field)
        .map((each) => ({
          label: textOf(each.querySelector('.oyl-hud__label') ?? each),
          box: boxOf(each) as Box,
        })),
      screen: {
        left: bounds.left,
        top: bounds.top,
        right: bounds.left + window.innerWidth,
        bottom: bounds.top + window.innerHeight,
        width: window.innerWidth,
        height: window.innerHeight,
      },
    };
  });
}

/** The round's two fields on a Delivery stage — #1812. */
const DELIVERY_LABELS: readonly string[] = ['Houses', 'Score'];

/** @see DeliveryMeasurement */
function measureDelivery(): DeliveryMeasurement[] {
  return [...document.querySelectorAll('[data-oyl-delivery-stage]')].map((stage) => {
    const fields = [...stage.querySelectorAll('.oyl-hud__field')];
    const label = (each: Element): string => textOf(each.querySelector('.oyl-hud__label') ?? each);
    const bounds = stage.getBoundingClientRect();
    return {
      stage: stage.getAttribute('data-oyl-delivery-stage') ?? '',
      panel: boxOf(stage.querySelector('.oyl-hud__fields--secondary')),
      fields: fields
        .filter((each) => DELIVERY_LABELS.includes(label(each)))
        .map((each) => {
          const value = each.querySelector('.oyl-hud__value');
          return {
            label: label(each),
            box: boxOf(each) as Box,
            valueOverflows: value === null ? true : value.scrollWidth > value.clientWidth,
          };
        }),
      others: fields
        .filter((each) => !DELIVERY_LABELS.includes(label(each)))
        .map((each) => ({ label: label(each), box: boxOf(each) as Box })),
      actions: [...stage.querySelectorAll('.oyl-hud__actions')].flatMap((panel) => [
        { label: 'the ride controls', box: boxOf(panel) as Box },
        ...[...panel.querySelectorAll('button')].map((control) => ({
          label: textOf(control),
          box: boxOf(control) as Box,
        })),
      ]),
      screen: {
        left: bounds.left,
        top: bounds.top,
        right: bounds.left + window.innerWidth,
        bottom: bounds.top + window.innerHeight,
        width: window.innerWidth,
        height: window.innerHeight,
      },
    };
  });
}

/** Each value's box and each panel's, relative to its own stage. */
function valueBoxes(stage: string): Map<string, DOMRect> {
  const root = document.querySelector(`[data-oyl-region-stage="${stage}"]`);
  const boxes = new Map<string, DOMRect>();
  if (root === null) return boxes;
  const origin = root.getBoundingClientRect();
  for (const field of root.querySelectorAll('.oyl-hud__field')) {
    const label = textOf(field.querySelector('.oyl-hud__label') ?? field);
    const value = field.querySelector('.oyl-hud__value');
    if (value === null) continue;
    const box = value.getBoundingClientRect();
    boxes.set(label, new DOMRect(box.x - origin.x, box.y - origin.y, box.width, box.height));
  }
  // And every panel, so a region that pushed a whole panel along — values and
  // all, none of them overflowing — is a displacement too.
  root.querySelectorAll('.oyl-hud__panel').forEach((panel, index) => {
    const box = panel.getBoundingClientRect();
    boxes.set(
      `panel ${String(index)} (${panel.className})`,
      new DOMRect(box.x - origin.x, box.y - origin.y, box.width, box.height),
    );
  });
  return boxes;
}

/** @see Displacement */
function measureDisplacement(): Displacement[] {
  const empty = valueBoxes('empty');
  const populated = valueBoxes('populated');
  return [...empty].map(([label, before]) => {
    const after = populated.get(label);
    return after === undefined
      ? { label, dx: Number.NaN, dy: Number.NaN, dw: Number.NaN, dh: Number.NaN }
      : {
          label,
          dx: after.x - before.x,
          dy: after.y - before.y,
          dw: after.width - before.width,
          dh: after.height - before.height,
        };
  });
}

/** The plan view of the first shipping panel. @see PlanMeasurement */
function measurePlan(): PlanMeasurement | undefined {
  const panel = document.querySelector('[data-oyl-control="false"]');
  const svg = panel?.querySelector('.oyl-hud__plan-svg');
  if (svg === undefined || svg === null) {
    return undefined;
  }
  const box = svg.getBoundingClientRect();
  const roads = [...svg.querySelectorAll('.oyl-hud__plan-line')];
  const boxes = roads.map((road) => road.getBoundingClientRect());
  const width =
    boxes.length === 0
      ? 0
      : Math.max(...boxes.map((r) => r.right)) - Math.min(...boxes.map((r) => r.left));
  const height =
    boxes.length === 0
      ? 0
      : Math.max(...boxes.map((r) => r.bottom)) - Math.min(...boxes.map((r) => r.top));
  const mark = svg.querySelector('.oyl-hud__plan-here')?.getBoundingClientRect();
  return {
    width: box.width,
    height: box.height,
    roadWidth: width,
    roadHeight: height,
    roads: roads.length,
    mark: mark === undefined ? undefined : { width: mark.width, height: mark.height },
    minimumMarkPixels: RIDER_MARK_MINIMUM_PIXELS,
    lines: roads.map((road) => {
      const style = window.getComputedStyle(road);
      return {
        part: road.getAttribute('data-oyl-plan-part') ?? '',
        strokeWidth: style.strokeWidth,
        dash: style.strokeDasharray,
        stroke: style.stroke,
      };
    }),
  };
}

async function run(): Promise<void> {
  const container = document.querySelector<HTMLDivElement>('#hud');
  if (container === null) {
    throw new Error('the harness page is missing its #hud container');
  }
  // `flushSync` so the tree is in the document before anything is stripped or
  // measured. `createRoot().render` is asynchronous, and a measurement taken
  // against an empty container is the vacuous pass this whole page exists to
  // rule out.
  // #2600: the ride controls drawn and every panel open, as this page
  // measures them; `ride-chrome.browser.spec.ts` measures them hidden.
  writeRideChrome(localStorage, { autoHide: false, collapsed: [] });
  flushSync(() => {
    createRoot(container).render(
      <StrictMode>
        <Harness />
      </StrictMode>,
    );
  });
  undoWordRule(container);
  hideControlRegion(container);
  // ⚠️ Before anything is measured. Text is measured in whatever font is
  // resolved at the time, and a measurement taken before the font stack settles
  // is a measurement of a fallback. Nothing here loads a web font today —
  // `theme.css` asks for `system-ui` — which is exactly why waiting costs
  // nothing and why the day somebody adds one this page is already right.
  await document.fonts.ready;
  window.__oylHudMeasure = measure;
  window.__oylHudHarness = { ready: true, errors };
}

run().catch((error: unknown) => {
  errors.push(error instanceof Error ? error.message : String(error));
  window.__oylHudHarness = { ready: false, errors };
});
