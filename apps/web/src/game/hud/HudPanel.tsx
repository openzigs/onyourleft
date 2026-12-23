// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The ride HUD, for a phone clamped to a handlebar and read at arm's length.
 *
 * ## What the use context forces, and what it forbids
 *
 * #94 is explicit that this is not a shrunk desktop UI, and every decision below
 * follows from the context rather than from taste:
 *
 * - **Read at ~60 cm, in motion, out of breath, possibly sweating on the
 *   screen.** So: large type, high contrast, no hover state anywhere, and no
 *   information that has to be parsed rather than glanced at.
 * - **Found by position, not by reading.** `hudReadings` returns a fixed-length
 *   list in a fixed order, and a field with nothing to show is still rendered
 *   with a dash. A field that vanished would move every field after it, which is
 *   how a rider ends up reading labels at threshold.
 * - **Sweat and gloves break touch.** The two mid-ride controls are sized by
 *   {@link CONTROL_MINIMUM_PIXELS}, well above the WCAG 2.2 minimum, because the
 *   minimum assumes a dry fingertip and a stationary user.
 *
 * ⚠️ **It is DOM over the canvas, not drawn into it**, and that is load-bearing
 * three times over. The text stays vector-sharp when `quality.ts` reduces the
 * world's render scale — which is why reducing resolution is the *first* thing
 * that policy gives up. The a11y gate can audit it, so #94's contrast criterion
 * is checkable at all. And a screen reader can read it, which nothing drawn into
 * a canvas can offer.
 *
 * ## Since #423 it is an OVERLAY, and that changes its shape and not its nature
 *
 * The world is full-bleed while a ride runs and this component is laid over it.
 * So it is no longer one panel: it is **four small solid panels and the gap
 * between them**, because a single panel over a full-bleed world is a panel
 * over the road. `theme.css` §`.oyl-game--riding .oyl-hud` places them; what
 * this file decides is what is *in* each, and the DOM order, which is the order
 * a screen reader and the tab key meet them in and is unchanged from before:
 *
 * | panel | holds | corner (landscape) |
 * |---|---|---|
 * | `primary` | power, cadence, heart rate — `fields.ts` §`ReadingTier` | top, start |
 * | `secondary` | every other reading | top, end |
 * | `route` | the elevation strip and the plan view | bottom, start |
 * | `actions` | the trainer line, then Pause, End ride and the touch lock (#1482) | bottom, end |
 *
 * ⚠️ **Every panel is OPAQUE and the container paints nothing.** `.oyl-hud`
 * used to carry the surface; it now spans the whole world and must not, so the
 * surface moved to `.oyl-hud__panel` and `hud-surface.a11y.test.ts` moved with
 * it. The frosted-glass look the genre uses is **not available here,
 * deliberately** — `design/tokens.ts` §`hudSurface` says why, and #423 says
 * that changing it is an ADR rather than a CSS edit.
 *
 * ⚠️ **Nothing here assumes what is BEHIND it.** The panels are positioned
 * against the stage, not against the `<canvas>`, and nothing reads the canvas's
 * box. #433 wants a native renderer beneath a transparent WebView; this layer
 * is the prerequisite for that and would not need to change for it.
 */

import type { Watts } from '@onyourleft/domain';
import { Fragment, useEffect, useRef, useState, type JSX, type ReactNode } from 'react';

import { REPLAN_KEEP_BUTTON } from '../../workout/replan-disclosure';
import { REPLAN_OFF_BUTTON } from '../../workout/replan-text';
import { useUnits } from '../../units/context';
import { RIDE_SIZE_CLASS } from '../../design/Button';
import { useTimeOfDay } from '../../design/time-of-day';

import { NO_READING, type HudInput, type TrainerLine } from './fields';
import type { ControllerPort } from '../delivery/controller-port';
import type { LaneInputPort } from '../delivery/lane-input-port';
import { HudCore } from './HudCore';
import { SIMULATED_MOVING_SENTENCE } from '../simulated-rider';
import { PlanTrace } from './PlanTrace';
import type { TraceSample } from './recent-trace';
import {
  DEFAULT_HUD_LAYOUT,
  deliveryGame,
  panelShown,
  type HudLayoutPreference,
} from './hud-layout-preference';
import { StreetMap } from './StreetMap';
import { RaceStandings } from './RaceStandings';
import { NearbyRiders } from './NearbyRiders';
import { NEARBY_TEXT, type NearbyRidersView } from './nearby-riders';
import { LapSplits } from './LapSplits';
import { LAP_SPLITS_TEXT, lapSplits } from './lap-splits';
import { planLap } from './plan';
import type { LapFigures } from '../../recording/laps';
import { RoomReport, type RoomReportTarget } from './RoomReport';
import type { RoomReportAnswer, RoomReportReason } from '../../net/room-session';
import type { RaceStandingsView } from '../room-ride';
import type { ThrowInputPort } from '../delivery/throw-input-port';
import type { ItemInputPort } from '../lap-race/item-input-port';
import type { SteerInputPort } from '../steer-port';
import type { GroupRideRiderInput } from '../group-ride/rider-input';
import type { JunctionInput } from './JunctionChoicePrompt';
import { WorkoutStrip } from '../../workout/WorkoutGraph';
import { deviceStorage } from './announce-preference';
import { HIDES_ATTRIBUTE } from './controls-reveal';
import {
  readRideChrome,
  toggleCollapsed,
  writeRideChrome,
  type CollapsiblePanel,
  type RideChromePreference,
} from './ride-chrome-preference';
import type { WorkoutGraphInput } from '../../workout/workout-graph';
import type { WorldCorridor } from '../world-data/corridor';

/**
 * What the HUD needs beyond its readings.
 *
 * ⚠️ `units` is **omitted** from {@link HudInput} rather than inherited: the
 * component reads the preference from `units/context.tsx` and the pure
 * function takes it as a parameter, so there is exactly one way in on each
 * side of the seam. A prop as well would be a second source for the same
 * answer, and the two could disagree on the screen a rider stares at for an
 * hour — which is the failure #238 is about. `timeOfDay` is omitted for the
 * same reason (#2072): this component reads the device's clock itself.
 */
export interface HudPanelProps extends Omit<HudInput, 'units' | 'timeOfDay'> {
  /**
   * Which panels the rider turned off and how large the numbers are — #2079,
   * `hud-layout-preference.ts`, read from this device as the ride began.
   * Absent, every panel at the normal size.
   */
  readonly layout?: HudLayoutPreference | undefined;
  /**
   * Every lap the recording has stated so far, in order — #2080, the last
   * answer of `GameTrainerPort.courseLine` as `GameView` kept it. On a loop
   * they are the lap splits panel's (`lap-splits.ts`); absent, no panel (the
   * demo renders `HudCore` alone and has none).
   */
  readonly laps?: readonly LapFigures[] | undefined;
  /**
   * The recorder's average power over the lap in progress — #2263, the lap
   * splits' *Now* row (`GameTrainerPort.rideLapAveragePower`). Absent, a dash.
   */
  readonly lapPower?: Watts | undefined;
  /**
   * The last ten minutes of power and heart rate — #2078, `recent-trace.ts`'s
   * ring as `GameView` last read it, written once a second. Absent, no graph
   * (the demo, and a ride before its first second).
   */
  readonly recent?:
    { readonly samples: readonly TraceSample[]; readonly written: number } | undefined;
  /**
   * The HUD is out of reach — #4362's review: built under the realistic
   * world's loading screen, which covers it. Inert, it takes no focus and is
   * out of the accessibility tree, its live regions with it, so a hidden
   * *Pause* cannot be pressed and nothing is said from under the screen.
   * Absent, the HUD is the rider's as always.
   */
  readonly inert?: boolean | undefined;
  /** Pauses the ride. Large target — see {@link CONTROL_MINIMUM_PIXELS}. */
  readonly onPause: () => void;
  /**
   * *End ride*. Same size. Since #2349 it ASKS rather than ends: `GameView`
   * opens the end-of-ride question, handed in as {@link endQuestion}.
   */
  readonly onEnd: () => void;
  /**
   * The end-of-ride question while it is open — #2349, `ride/EndRideQuestion`
   * as `GameView` builds it — or `undefined`. While it is open it stands in
   * the actions panel IN PLACE of *Pause*, *End ride* and the rows under
   * them, so the panel holds the trainer line and the question and nothing
   * else: no answer can be missed among other controls, and the panel is no
   * taller than it must be. Closed, focus goes back to *End ride*.
   */
  readonly endQuestion?: ReactNode;
  /** Whether the ride is currently paused, so the control says which it does. */
  readonly paused: boolean;
  /**
   * What the trainer is being asked for, or `undefined` when nothing is (#373).
   *
   * ⚠️ **Absent rather than a nought**, on the `NO_READING` precedent: a rider
   * with no trainer, or one whose machine does not offer simulation mode, is
   * not told a gradient of zero was sent to it. `GameView` supplies this only
   * once a gradient session has written something and has no fault to report —
   * a fault is a `StatusMessage`, because it is a thing to act on rather than a
   * thing to read.
   *
   * `fields.ts` §{@link TrainerLine} records why this is a row of the panel
   * rather than a tenth grid field.
   */
  readonly trainer?: TrainerLine | undefined;
  /**
   * The workout in progress, for its graph — #1307. `undefined` on an
   * ordinary game ride, which draws the route plan as it always has.
   */
  readonly workout?: WorkoutGraphInput | undefined;
  /**
   * Anything the ride has to *say* — a fault, a road that is not reaching the
   * trainer — laid out by the HUD so that it cannot land on a panel (#423).
   *
   * ⚠️ **A slot rather than a sibling of this component**, and the reason is
   * geometry: over a full-bleed world everything is positioned against the
   * stage, and two things positioned independently against one box overlap the
   * day either grows. Inside the HUD's own grid a notice gets a cell nothing
   * else can occupy. `GameView` still decides *what* is said; the markup it
   * passes is its own `StatusMessage`s, which are opaque and carry token pairs
   * `contrast.a11y.test.ts` already checks.
   */
  readonly notices?: ReactNode;
  /**
   * A notice that stands for the WHOLE ride — the road not reaching the
   * trainer — and that a rider can put away once it is read (#437).
   *
   * ⚠️ **Collapsed is visually hidden by clip, never removed.** The sentence
   * stays in the document where it was, so a screen-reader user who has not
   * reached it yet still can. (It is no longer a live region — since #445 the
   * HUD's one region speaks it — but it is still a sentence somebody may be
   * reading with their finger.) What collapsing gives back is
   * the grid cell: on a phone the notice takes the route panel's, and a
   * collapsed one takes none — `theme.css` §"WHERE THERE IS NO FREE CELL".
   *
   * ⚠️ **Separate from {@link notices}**, which are faults and always shown:
   * a refused gradient is a thing to act on NOW, and a rider must not be able
   * to put it away by mistake.
   */
  /**
   * The one sentence the announcer last produced, or `''` — #397.
   *
   * ⚠️ **Required, and that is the wiring, not a style.** docs/agents/wiring-gate.md §4j's
   * third limit is that an optional prop nobody supplies is green in every
   * gate, and an announcer threaded in as one would announce nothing in the
   * shipped app with the whole suite passing. `GameView` computes it through
   * `announce.ts`; the compiler refuses a HUD without it.
   */
  readonly announcement: string;
  /**
   * The mute and the volume — #400, WCAG 2.2 SC 1.4.2 — or `undefined` for a
   * rider who has not turned sounds on. In the actions panel, under *Pause*
   * and *End ride*, so the way to stop a sound is where the way to stop the
   * ride is.
   */
  readonly sound?: ReactNode;
  /**
   * The rider's own draft strength — #4591, the owner's ruling of 2026-12-20
   * (`DraftStrengthControl.tsx`): a slider, on a group ride in a room that
   * drafts. `undefined` on every other ride, a race in a room included. In
   * the actions panel, under the room's row.
   */
  readonly draftStrength?: ReactNode;
  /**
   * The paired side camera — #551: one line, and *Stop side camera* while the
   * phone films or the link is lost. `undefined` with no pairing.
   *
   * ⚠️ **In the actions panel rather than the notice slot**, and #437 is why:
   * a notice on a phone takes the route panel's cell, and a line that says
   * "filming" for a whole ride would take it for the whole ride. What IS in
   * the notice slot is the exception — a lost link — which `GameView` puts in
   * {@link notices} and leaves `line` undefined for.
   *
   * ⚠️ **Words only** — ADR 0033's *"no preview on the tablet"*.
   */
  readonly sideCamera?:
    { readonly line: string | undefined; readonly onStop: (() => void) | undefined } | undefined;
  /**
   * The simulated rider's mark — #1992: the sentence that says this ride is
   * simulated, in the actions panel (after Pause and End ride) for every frame of the ride, so a
   * screenshot of it cannot pass for a real effort. Absent on every real ride.
   * One string a sentence: each is set as its own inline box
   * (`theme.css` §`.oyl-hud__simulated`), so a line breaks between the
   * sentences rather than inside one.
   */
  readonly simulated?: readonly string[] | undefined;
  /**
   * Another rider's ghost — #331: whose it is, and *Stop ghost*, which takes
   * it off the road and the HUD for the rest of the ride. `undefined` for the
   * rider's own best and for no ghost. Their name also labels the gap field.
   */
  readonly ghostStop?: { readonly rider: string; readonly onStop: () => void } | undefined;
  /**
   * The room's one control — #783: follow the next rider near you, by the
   * room's own rider order (never by who is ahead), so the gap field is to
   * ONE chosen rider and nothing on the HUD ranks the room. `undefined` on a
   * ride with no room, and when nobody else is near.
   */
  readonly onFollowNext?: (() => void) | undefined;
  /**
   * *Report* — #789: the rider *Follow* chose, reported to the instance's
   * moderators in two presses (`RoomReport.tsx`). `undefined` with nobody
   * followed, and on a ride with no room.
   */
  readonly report?:
    | {
        readonly target: RoomReportTarget;
        readonly onReport: (riderId: number, reason: RoomReportReason) => Promise<RoomReportAnswer>;
      }
    | undefined;
  /**
   * *Keep the plan* — #1244, ADR 0048 D-7: set only while an accepted re-plan
   * waits for the workout's next block, so the control is on the HUD exactly
   * when there is a change to refuse, and a rider does not leave the game to
   * refuse it. `undefined` at every other time, and on a ride with no workout.
   *
   * ⚠️ **On a row of its own under *Pause* and *End ride***, which keep their
   * places. It is a ride-time control (`design/ride-time-controls.ts`) at
   * #669's 48 px. `browser/ride-workout.browser.spec.ts` §"#1244" measures it inside
   * the viewport, and no panel over the rider at the tablet viewports.
   *
   * #1324: with it, `sentence` — the waiting move's own sentence from
   * `workout/replan-text.ts` §`replanSentence`, and nothing else — on a line
   * above the control, so a rider with announcements off can read what
   * change the control refuses. ⚠️ **Not a live region** (#445): the HUD's
   * one region speaks it, with announcements on. ⚠️ **Nothing of what the
   * move replaced is drawn**: the HUD's strip (#1307) has no plan ahead in it
   * to outline, and the sentence says what changes. ⚠️ **On a phone the line
   * gives way** (`theme.css` §"#1324"), where with the longest sentence the
   * panel ran off the stage or over the rider; the tablets show it.
   */
  readonly keepPlan?: { readonly sentence: string; readonly onKeep: () => void } | undefined;
  /**
   * *Switch re-plans off* — #1329, ADR 0048 D-7: set for as long as the
   * running workout has re-plans on, so a rider in the game can stop what is
   * being sent without leaving it. The Ride screen's control and the same
   * controller call (`GameTrainerPort.switchReplansOff`); once pressed it is
   * gone for the rest of the workout, as there. `undefined` otherwise.
   *
   * ⚠️ **On a row of its own, LAST**, under *Keep the plan* when a move
   * waits, for that control's reason (a third control in the Pause row
   * wraps and stretches the row). #669's 48 px, like *Keep the plan*.
   * `browser/ride-workout.browser.spec.ts` §"#1329" measures it.
   */
  readonly onReplansOff?: (() => void) | undefined;
  readonly standingNotice?:
    | {
        readonly content: ReactNode;
        readonly expanded: boolean;
        readonly onToggle: () => void;
      }
    | undefined;
  /**
   * The lap of the course that has just ended — #1312: `GameView` hands it in
   * for a few seconds of ride after each lap, and `undefined` otherwise.
   *
   * ⚠️ **Shown only when the notice cell is otherwise EMPTY** — no fault, no
   * safety notice ({@link notices}), and no standing notice open. On a phone
   * the cell is the route panel's (#437) and it holds one notice well and two
   * badly: #585 and #647 each measured a pair of notices running over the
   * rider or pushing *End ride* off the stage. A lap is the one notice that
   * is nothing to act on, so it is the one that gives way; its sentence is
   * still said by the HUD's one region to a rider with announcements on
   * (`announce.ts`, rank 5e — with them off a lap that gives way is neither
   * shown nor said), and its figures are on the ride's page afterwards. Decided here rather than in `GameView` so that the rule
   * reads the notices that ARE rendered, not a second list of their
   * conditions. `browser/ride-workout.browser.spec.ts` §"#1312" measures it alone at
   * every overlay viewport.
   */
  readonly lapNotice?: ReactNode;
  /**
   * A light ride notice — #2388, `ride-notice.ts`: a riding streak, for a few
   * seconds of ride. ⚠️ **Shown only when the notice cell is otherwise EMPTY
   * and no lap is in it, and never while *Lock* is on** — it is the notice
   * with least to say, so it gives way to every other, and `HudCore` decides
   * from what is rendered, as for {@link lapNotice}.
   */
  readonly rideNotice?: ReactNode;
  /**
   * Told each time the rider turns *Lock* on or off — #2388: `GameView` holds
   * a ride notice back while it is on. The lock itself stays the HUD's own.
   */
  readonly onTouchLock?: ((locked: boolean) => void) | undefined;
  /**
   * Whether the climb callout's sentence is a live region — #2593: `true`
   * only where the HUD's one region does NOT say climbs, so the climb is
   * never announced twice (`ClimbCallout.tsx`, `announce-preference.ts`
   * §`climbsSpoken`). `GameView` hands it in on every ride; absent (the demo,
   * whose region says nothing) the callout is drawn and is silent.
   */
  readonly climbCalloutLive?: boolean;
  /**
   * A race's standings — #1347, ADR 0051 — while the room sends them: the
   * riders around this one, the room's gap to each and their live W/kg.
   * `undefined` on every other ride, in a group ride, and while the room's
   * connection is lost (`room-ride.ts` §`raceStandings`).
   */
  readonly standings?: RaceStandingsView | undefined;
  /**
   * The riders near this one on a free ride — #2386, `nearby-riders.ts`: the
   * pacer, with no room (ADR 0051 D-3 gives a room's group ride no list).
   * Drawn in the standings' place, so only where there are no
   * {@link standings}; `undefined` with nobody else on the road and on a ride
   * with a mode of its own.
   */
  readonly nearby?: NearbyRidersView | undefined;
  /**
   * The map data's credit — #1552, ADR 0054 D-3.6 — on a ride whose world
   * holds map-derived items, and `undefined` on every other (the stylised
   * world, and a realistic one drawn wholly procedurally). `GameView` decides
   * when; this only sets it, small, as the HUD's last child, which
   * `theme.css` §`.oyl-hud__attribution` puts in a corner of the stage clear
   * of every panel, on its own opaque backing (#423). Plain text: never a
   * live region, because it says nothing that changes.
   */
  readonly attribution?: string | undefined;
  /**
   * The corridor of map data this ride's world was given — at the press, or
   * once a late read is taken up (#4408) — #2290. With it the plan view is a street map around the rider
   * (`StreetMap.tsx`), drawn from this and never from a request; `undefined`
   * on every ride with no corridor, which draws the route's outline as before.
   * A workout's strip still takes the panel while one runs. `GameView` hands
   * it exactly when it hands {@link attribution}, so the map is never drawn
   * without its credit. #3106: on an open-world ride it is the streets the
   * ride holds round the rider (`open-world/street-corridor.ts`), a new one
   * whenever a block is read or let go, and the map follows it.
   */
  readonly corridor?: WorldCorridor | undefined;
  /**
   * A Delivery round's throws — #1810, ADR 0059 D-5: where a press on the
   * HUD's throw control, or a key, hands the throw the rider asked for. With
   * it the HUD shows `ThrowControl` in its actions panel, inside the touch
   * lock and exempt from none of it; `undefined` on every ride that runs no
   * round, which is every ride but one `GameView` runs a round in (#1816).
   */
  readonly throwing?: ThrowInputPort | undefined;
  /**
   * A Delivery round's or a lap race's steering — #1820, #1901: where a lane
   * key hands the lane change the rider asked for. With it the HUD listens
   * for `lanes.ts` §`STEER_KEYS` (`SteerKeys.tsx`), and draws nothing;
   * `undefined` on every ride that runs neither (#1853, #1906).
   */
  readonly steering?: SteerInputPort | undefined;
  /**
   * A lap race's item use — #1901, ADR 0060 D-13: where a press on the HUD's
   * item control, the item key or a pad's button asks to use the held item.
   * With it the HUD shows `ItemControl` in its actions panel, inside the
   * touch lock and exempt from none of it; `undefined` on every ride that
   * runs no lap race (#1906).
   */
  readonly items?: ItemInputPort | undefined;
  /**
   * A paired steering controller — #1827. With it, and a round's ports, the
   * HUD hands the controller's lane changes, lanes and throws to them
   * (`ControllerIntents.tsx`), and draws nothing; `undefined` on every ride
   * that runs no round, and wherever no controller is paired.
   */
  readonly controller?: ControllerPort | undefined;
  /** A Delivery round's lane, as a controller's handlebar angle asks for one — #1827. */
  readonly lanes?: LaneInputPort | undefined;
  /**
   * An open-world ride's junctions — #2898, ADR 0088 D-3 and D-3.1: the
   * prompt for the next junction as the rider stands now, and where a press
   * goes. With it the HUD shows `JunctionChoicePrompt` in its actions panel,
   * inside the touch lock and exempt from none of it, listens for the turn
   * keys, and hands a pad's turn buttons to the same press
   * (`GamepadIntents.tsx`). `undefined` on every other ride. `GameView` hands
   * it in on an open-world ride (#3013). ⚠️ It is an optional prop, which the
   * wiring gate cannot see dropped (`wiring-gate.md` §Limits):
   * `open-world/junction-wiring.test.tsx` is what goes red.
   */
  readonly junction?: JunctionInput | undefined;
  /**
   * A group ride's pull-off press and sit-in choice — #3307, ADR 0101 D-3.7:
   * whether the rider is on the front and sitting in on this frame, and where
   * a press goes. With it the HUD shows `GroupRideControls` in its actions
   * panel, inside the touch lock and exempt from none of it, listens for the
   * pull-off key, and hands a pad's buttons to the same press
   * (`GamepadIntents.tsx`). `undefined` on every other ride. ⚠️ An optional
   * prop, which the wiring gate cannot see dropped (`wiring-gate.md`
   * §Limits): `group-ride/group-ride-wiring.test.tsx` is what goes red.
   */
  readonly groupRideInput?: GroupRideRiderInput | undefined;
}

/**
 * #2600: the attribute that fades a control with *Pause* and *End ride*
 * (`controls-reveal.ts`). On every control in the actions panel's rows, and on
 * none of what they SAY — the simulated ride's mark, a re-plan's sentence and
 * the side camera's line stay drawn, because a reading is not a control.
 */
const HIDES = { [HIDES_ATTRIBUTE]: '' } as const;

/** What the ride HUD's two controls say. @see HudCoreProps.labels */
const RIDE_LABELS = { resume: 'Resume', end: 'End ride' } as const;

/**
 * The ride HUD: {@link HudCore}, with what only a rider's own ride has — a
 * workout's strip, a room's controls and standings, the side camera, the
 * ghost, the sounds and the re-plan controls — in its slots (#1650).
 */
export function HudPanel(props: HudPanelProps): JSX.Element {
  const units = useUnits();
  // #2072: the time of day, read here rather than handed in, so every ride's
  // HUD has its clock and the demo's (which renders `HudCore` alone) has none.
  const timeOfDay = useTimeOfDay();
  const {
    workout,
    sound,
    draftStrength,
    sideCamera,
    simulated,
    ghostStop,
    onFollowNext,
    report,
    keepPlan,
    onReplansOff,
    standings,
    nearby,
    laps,
    lapPower,
    corridor,
    ...shared
  } = props;
  // #2080: a loop's lap splits, where a race's standings are; in a race the
  // two share that place and the rider swaps them, standings first.
  const [racePanel, setRacePanel] = useState<'standings' | 'laps'>('standings');
  // #2600: the controls' auto-hide and the collapsed panels, from this
  // device as the HUD mounts; a tab pressed mid-ride is kept at once, so the
  // next ride opens with the same panels collapsed.
  const [chrome, setChrome] = useState<RideChromePreference>(() => readRideChrome(deviceStorage()));
  // #2600: a report's reasons or its answer are on show — held drawn, as a
  // line read rather than pressed (`RoomReport`'s `onOpen`).
  const [reporting, setReporting] = useState(false);
  const toggle = (panel: CollapsiblePanel): void => {
    const next = toggleCollapsed(chrome, panel);
    setChrome(next);
    writeRideChrome(deviceStorage(), next);
  };
  const swapRef = useRef<HTMLButtonElement>(null);
  const swapped = useRef(false);
  useEffect(() => {
    // The press unmounts the panel it was in, so focus follows it to the
    // control in the panel that took its place rather than falling to the page.
    if (swapped.current) {
      swapped.current = false;
      swapRef.current?.focus();
    }
  }, [racePanel]);
  const standingsShown =
    standings !== undefined && panelShown(props.layout ?? DEFAULT_HUD_LAYOUT, 'standings');
  // #2386: the riders near you, in the standings' place where there is no
  // race, and not at all when the rider turned them off.
  const nearbyShown =
    standings === undefined &&
    nearby !== undefined &&
    panelShown(props.layout ?? DEFAULT_HUD_LAYOUT, 'nearby');
  // #2514: a Delivery round's game strip draws no lap table. @see deliveryGame
  const splitsShown =
    laps !== undefined &&
    // #2263: the rider may turn the splits off in Settings, as the standings.
    panelShown(props.layout ?? DEFAULT_HUD_LAYOUT, 'laps') &&
    planLap(props.profile, props.state.ride.distance) !== undefined &&
    !deliveryGame(props.layout ?? DEFAULT_HUD_LAYOUT, props.delivery);
  const swap = (to: 'standings' | 'laps'): ReactNode =>
    (standingsShown || nearbyShown) && splitsShown ? (
      <button
        ref={swapRef}
        type="button"
        className={`oyl-hud__control oyl-hud__swap ${RIDE_SIZE_CLASS}`}
        onClick={() => {
          swapped.current = true;
          setRacePanel(to);
        }}
      >
        {to === 'laps'
          ? LAP_SPLITS_TEXT.showLaps
          : nearbyShown
            ? NEARBY_TEXT.show
            : LAP_SPLITS_TEXT.showStandings}
      </button>
    ) : undefined;
  const splits =
    laps === undefined || !splitsShown ? null : (
      <LapSplits splits={lapSplits(laps, props.lapSeconds, lapPower)} swap={swap('standings')} />
    );
  return (
    <HudCore
      {...shared}
      units={units}
      timeOfDay={timeOfDay}
      labels={RIDE_LABELS}
      chrome={{
        // #2600: a line the actions panel holds to be READ — the simulated
        // ride's mark (#1992, every frame of the ride), a waiting re-plan's
        // sentence, the side camera's line, a report's reasons and answer — holds the controls drawn: the
        // panel is clipped below the trainer's line once they fade, and none of these may go with it.
        autoHide:
          chrome.autoHide &&
          simulated === undefined &&
          keepPlan === undefined &&
          sideCamera?.line === undefined &&
          !reporting,
        collapsed: chrome.collapsed,
        onToggle: toggle,
      }}
      // #2600: the tab's word for the place a race's standings and a loop's
      // lap splits share — the race's, while a race runs.
      // #2386: and the riders near you, on a free ride.
      afterActionsTab={
        standingsShown
          ? 'Race'
          : nearbyShown && (splits === null || racePanel !== 'laps')
            ? NEARBY_TEXT.tab
            : 'Laps'
      }
      touchLock
      // #2385: the route's map is the figure, and so may be drawn as the
      // compact tile, on every ride but a workout's, whose strip is the figure.
      routeTile={workout === undefined}
      routeFigure={
        /*
          #285 — the other axis. The strip above says how far is left; this says
          where on the road that is. It is handed the ride's own odometer and
          nothing else, for the reason `ElevationStrip` is handed
          {@link profileReading}: there is no second value in existence for it
          to drift from. ⚠️ **The odometer rather than the strip's fraction**,
          which is already wrapped — this component needs the unwrapped one,
          because `riderMark` composes `distanceOnRoute` itself and wrapping
          twice is not the same as wrapping once. Since #287 both panels wrap
          through `plan.ts` §`planProgress`; before it, the strip clamped and
          this comment recorded why the plan view could not read its number.
        */
        workout === undefined ? (
          corridor === undefined ? (
            <PlanTrace profile={props.profile} distance={props.state.ride.distance} />
          ) : (
            // #2290: the map data this ride holds, around the rider, in the
            // plan view's box. The same odometer, for the same reason.
            <StreetMap
              corridor={corridor}
              profile={props.profile}
              distance={props.state.ride.distance}
              // #3106: an open-world ride's map says no share of a route ridden.
              openEnded={props.openEnded}
            />
          )
        ) : (
          // #1307: while a workout runs, its strip takes the route plan's
          // place and its size — `oyl-hud__plan-svg` sizes both — so this
          // panel is the height it was and covers no more of the rider
          // (#1169). The workout owns the trainer then, so the road's shape
          // is not what sets the resistance; the elevation strip above stays.
          // ⚠️ No `oyl-hud__plan` wrapper: no rule in `theme.css` names that
          // class, and one was here with nothing to measure what it did.
          <WorkoutStrip workout={workout} />
        )
      }
      moreActions={(focus) => (
        <>
          {simulated === undefined ? null : (
            <p className="oyl-hud__simulated">
              {/*
                The focus readout has no *Moving* field, so the sentence that
                explains its dash goes while that readout is drawn (owner
                ruling of 2026-11-09 on PR #2406).
              */}
              {(focus
                ? simulated.filter((sentence) => sentence !== SIMULATED_MOVING_SENTENCE)
                : simulated
              ).map((sentence, index) => (
                <Fragment key={sentence}>
                  {index === 0 ? null : ' '}
                  <span>{sentence}</span>
                </Fragment>
              ))}
            </p>
          )}
          {/*
              #1244: *Keep the plan*, on a row of its own under Pause and End ride
              and only while a re-plan waits. ⚠️ **Not a third control in the row
              above**, and that was measured: three controls share that row's
              width equally, 72 px each on a phone, where "Keep the plan" wraps to
              three lines and is 75 px tall — and a row stretches every control
              in it, so *Pause* was 75 px tall with its own floor stripped and
              `ride-targets.browser.spec.ts` could no longer tell whether the
              declared size was what held it. On its own row it is one line, the
              panel's width, and #669's 48 px (`RIDE_SIZE_CLASS`) rather than the
              72 of the two a rider presses every ride. It needs no rule of its
              own in `theme.css`: the actions panel is a column that stretches
              its children and spaces them 8 px apart.
            */}
          {keepPlan === undefined ? null : (
            <>
              {/* #1324: the move's sentence, read before the control it explains. */}
              <p className="oyl-hud__plan-change">{keepPlan.sentence}</p>
              <button
                type="button"
                className={`oyl-hud__control oyl-hud__replan ${RIDE_SIZE_CLASS}`}
                onClick={keepPlan.onKeep}
                {...HIDES}
              >
                {REPLAN_KEEP_BUTTON}
              </button>
            </>
          )}
          {onReplansOff === undefined ? null : (
            <button
              type="button"
              className={`oyl-hud__control oyl-hud__replan ${RIDE_SIZE_CLASS}`}
              onClick={onReplansOff}
              {...HIDES}
            >
              {REPLAN_OFF_BUTTON}
            </button>
          )}
          {/*
              #551: the side camera's line and its stop, as ONE row under Pause and
              End ride, so the two a rider presses every ride keep their places.

              ⚠️ **The stop is #400's mute's size, 44 px, and not
              {@link CONTROL_MINIMUM_PIXELS}**, and that was measured rather than
              chosen. As a 72 px control on a row of its own the actions panel was
              236 px tall on a Mac and landed on the route panel at 736×360 and on
              the rider upright at 360×800 and 360×752; as a 72 px control beside
              the line it was 203 px on a Mac and 230 px on the CI runner's wider
              fonts, and ran off a 736×360 stage (`ride-conditions.browser.spec.ts`
              §"#551"). 44 px is SC 2.5.5's (AAA) target, which is what the mute
              beside it clears; the 72 px floor stays for *Pause* and *End ride*,
              which a rider presses every ride. Its visible word is "Stop" and its
              name is "Stop side camera" — the rest is visually hidden, so the
              name begins with what is seen (SC 2.5.3) and the line beside it says
              what is stopped.

              ⚠️ With #400's sound controls as well it did not fit any phone
              viewport (#576). It still renders HERE, beside Pause and End ride in
              the document, and on a phone `theme.css` §"SOUNDS ON AND A SIDE
              CAMERA PAIRED" lays it out elsewhere: in a panel of its own in the
              left column on its side, sharing the sound row upright.
            */}
          {sideCamera === undefined ? null : (
            <div className="oyl-hud__side-camera-row">
              {sideCamera.line === undefined ? null : (
                <p className="oyl-hud__side-camera">{sideCamera.line}</p>
              )}
              {sideCamera.onStop === undefined ? null : (
                <button
                  type="button"
                  className="oyl-button oyl-button--secondary oyl-hud__side-camera-stop"
                  onClick={sideCamera.onStop}
                  {...HIDES}
                >
                  Stop<span className="oyl-visually-hidden"> side camera</span>
                </button>
              )}
            </div>
          )}
          {ghostStop === undefined ? null : (
            <button
              type="button"
              className="oyl-button oyl-button--secondary oyl-hud__follow"
              onClick={ghostStop.onStop}
              {...HIDES}
            >
              Stop ghost
              <span className="oyl-visually-hidden"> of {ghostStop.rider}</span>
            </button>
          )}
          {/*
              #789: *Follow* and *Report* on ONE row, so a followed rider costs
              the actions panel no extra line; the reasons, while open, wrap onto
              the row's next. Keyed by the seat, so following somebody else
              closes a report that was about to be filed about the rider before
              (`RoomReport.tsx` §"Who it is filed about").
            */}
          {onFollowNext === undefined && report === undefined ? null : (
            <div className="oyl-hud__room-row" {...HIDES}>
              {onFollowNext === undefined ? null : (
                <button
                  type="button"
                  className="oyl-button oyl-button--secondary oyl-hud__follow"
                  onClick={onFollowNext}
                >
                  Follow<span className="oyl-visually-hidden"> the next rider near you</span>
                </button>
              )}
              {report === undefined ? null : (
                <RoomReport
                  key={report.target.riderId}
                  target={report.target}
                  onReport={report.onReport}
                  onOpen={setReporting}
                />
              )}
            </div>
          )}
          {draftStrength}
          {sound}
        </>
      )}
      afterActions={
        /*
        #1347: a race's standings, a panel of their own — on a tablet at the
        end edge under the secondary readings, on a phone visually hidden
        (`theme.css` §"A RACE'S STANDINGS"). After the actions in the
        document, so a screen reader meets Pause and End ride first, and
        never a live region (`RaceStandings.tsx` says why).
        */
        // #2079: and not at all when the rider turned the standings off.
        // #2080: and a loop's lap splits in their place, swapped by the rider.
        standings === undefined || !standingsShown ? (
          nearby === undefined || !nearbyShown ? (
            splits
          ) : splits !== null && racePanel === 'laps' ? (
            splits
          ) : (
            // #2386: a free ride's riders near you, in the same place. Where
            // the splits are drawn too, they sit behind it for a window under
            // 47 rem tall, where the riders panel is clipped (#2080's ruling).
            <>
              <NearbyRiders nearby={nearby} swap={swap('laps')} />
              {splitsShown && laps !== undefined ? (
                <LapSplits splits={lapSplits(laps, props.lapSeconds, lapPower)} behindNearby />
              ) : null}
            </>
          )
        ) : splits !== null && racePanel === 'laps' ? (
          splits
        ) : (
          <RaceStandings standings={standings} swap={swap('laps')} />
        )
      }
    />
  );
}

export { NO_READING };
