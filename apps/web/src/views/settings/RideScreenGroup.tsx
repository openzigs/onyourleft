// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Settings → Ride screen — #3642: what a ride shows, its layout, the size of
 * its numbers and its readings. Every section is moved here from
 * `views/SettingsView.tsx` unchanged.
 */

import { useState, type JSX } from 'react';

import { type UnitSystem } from '@onyourleft/store';

import { AdvancedOptions } from '../../design/AdvancedOptions';
import { Button } from '../../design/Button';
import { VisuallyHidden } from '../../design/VisuallyHidden';

import { SectionHeading } from '../../design/SectionHelp';
import { StatusMessage } from '../../design/StatusMessage';
import { deviceStorage, type PreferenceStorage } from '../../game/hud/announce-preference';
import {
  DEFAULT_HUD_LAYOUT,
  HUD_ARRANGEMENTS,
  HUD_DELIVERY_VIEWS,
  HUD_PANELS,
  HUD_POWER_VIEWS,
  HUD_ROUTE_VIEWS,
  HUD_TEXT_SIZES,
  climbCalloutChosen,
  deliveryEverything,
  panelShown,
  powerView,
  readHudLayout,
  totalsStripChosen,
  writeHudLayout,
  type HudArrangement,
  type HudDeliveryView,
  type HudLayoutPreference,
  type HudPanelId,
  type HudPowerView,
  type HudRouteView,
  type HudTextSize,
} from '../../game/hud/hud-layout-preference';
import {
  readRideChrome,
  writeRideChrome,
  type RideChromePreference,
} from '../../game/hud/ride-chrome-preference';
import { presentationFor } from '../../ride/MetricGrid';
import type { RideMetricId } from '../../ride/metrics';
import {
  chosenReadings,
  moveReading,
  readRideReadings,
  showReading,
  writeRideReadings,
  type RideReadingsChoice,
} from '../../ride/reading-choice';
import { ANNOUNCEMENTS_NOT_KEPT, ANNOUNCEMENTS_SAVED, type PanelMessage } from './shared';
import type { SettingsViewProps } from '../SettingsView';

/**
 * #2079: what each panel the rider may turn off is called here. The route's
 * names no view (#2385): what it draws is the "Route panel" choice below, and
 * the compact one has no height profile.
 */
const HUD_PANEL_LABELS: Readonly<Record<HudPanelId, string>> = {
  readings: 'Ride readings: speed, distance, the pacer and the rest',
  route: 'The route panel',
  graph: 'The last ten minutes of power and heart rate',
  standings: 'A race’s standings',
  // #2263. ⚠️ New rider-facing words, for the owner's approval.
  laps: 'Lap splits on a loop: this lap, the last and the best',
  // #2386. ⚠️ New rider-facing words, for the owner's approval.
  nearby: 'Riders near you on a free ride, with their gap and W/kg',
};

/** #2383: what each arrangement is called here. */
const HUD_ARRANGEMENT_LABELS: Readonly<Record<HudArrangement, string>> = {
  full: 'Full: every reading',
  focus:
    'Focus: power, cadence and heart rate large, with speed, average power, distance and ride time under them',
};

/** #2387: what the totals strip is called here. */
const HUD_TOTALS_STRIP_LABEL =
  'The ride’s totals along the bottom: lap, route, distance to go, average speed, energy and climb';

/** #2593: the climb callout's choice, on by default. */
const HUD_CLIMB_CALLOUT_LABEL = 'A climb callout: how far to the next climb, then to its top';

/**
 * #2385: what each way of drawing the route panel is called here. Neither
 * begins with a word another choice here begins with.
 */
const HUD_ROUTE_VIEW_LABELS: Readonly<Record<HudRouteView, string>> = {
  full: 'Height profile and map',
  compact: 'Compact: a small map with the gradient on it',
};

/** #2420: what each way of showing power is called here. */
const HUD_POWER_VIEW_LABELS: Readonly<Record<HudPowerView, string>> = {
  average: '3-second average',
  instant: 'Instant',
};

/**
 * #2514: what each Delivery layout is called here. ⚠️ New words, proposed to
 * the owner in #2514's pull request (old → new).
 */
const HUD_DELIVERY_VIEW_LABELS: Readonly<Record<HudDeliveryView, string>> = {
  game: 'The game strip only',
  everything: 'Everything, as on any ride',
};

/**
 * #2600: what the controls' auto-hide is called here. Its first word is no
 * other choice's here.
 */
const RIDE_CONTROLS_AUTO_HIDE_LABEL =
  'Hide Pause, End ride and the other ride controls until I touch the screen';

/** #2079: what each text size is called here. */
const HUD_TEXT_SIZE_LABELS: Readonly<Record<HudTextSize, string>> = {
  normal: 'Normal',
  large: 'Large',
  'extra-large': 'Extra large',
};

/**
 * The ride HUD's panels and the size of its numbers — #2079. Kept on this
 * device (`game/hud/hud-layout-preference.ts`) and read as the next ride
 * starts. **The notices, the controls and power, cadence and heart rate are
 * not offered**: a notice is where the HUD's safety sentences stand, and a
 * rider must always be able to pause. Since #2383 the rider may choose the
 * focus arrangement, which shows the gradient nowhere: it is a choice of
 * fewer numbers, made off the bike, and the full HUD is one choice away.
 * Since #2387 the rider may add the totals strip, off by default.
 *
 * Since #2385 the rider may draw the route panel compact: the map alone, with
 * the gradient on it, which puts the gradient back beside the focus readout.
 *
 * Since #2420 the rider may show power instant rather than as the 3-second
 * average, the default: what the HUD shows, and nothing the ride records.
 *
 * Every choice a target of at least 48 px (`theme.css` §".oyl-hud-layout"),
 * as every ride-time control is: it is set from the bars as often as the sofa.
 *
 * Since #3643 this section draws the three choices most riders make —
 * Layout, Size of the numbers and Ride controls — and {@link HudLayoutMore}
 * draws the other four under the group's *Advanced* disclosure. Both draw
 * from the ONE preference {@link RideScreenGroup} holds, and this section's
 * status message, outside the disclosure, says whether a change made in
 * either was kept.
 */
function HudLayoutPanel({
  layout,
  keep,
  chrome,
  keepChrome,
  message,
}: {
  readonly layout: HudLayoutPreference;
  readonly keep: (next: HudLayoutPreference) => void;
  readonly chrome: RideChromePreference;
  readonly keepChrome: (next: RideChromePreference) => void;
  readonly message: PanelMessage | undefined;
}): JSX.Element {
  return (
    <section className="oyl-panel oyl-hud-layout" aria-labelledby="oyl-hud-layout-heading">
      <SectionHeading
        level={3}
        id="oyl-hud-layout-heading"
        help={
          <>
            <p className="oyl-muted">
              What the game shows while you ride, from your next ride. Every notice is always shown,
              and so is each panel you have not collapsed. The ride controls hide after a few
              seconds until you touch the screen, unless you turn that off below. On a tablet each
              panel, Power, cadence and heart rate included, tucks away when you tap it during the
              ride and comes back when you tap its tab, and the game remembers which panels you
              tucked. Focus shows one compact readout at the top in place of every reading; a ride
              in a room, a Delivery round or a lap race keeps the full layout and draws no totals
              strip. The compact route panel is a small map with the gradient on it, in place of the
              height profile and the map. The text size applies on tablets held either way, and the
              totals strip on a tablet on its side and on one held upright that is at least 960
              pixels wide, like 1024 by 1366, or 736 to 815 pixels wide and at least 1088 tall, like
              800 by 1280, but not between those widths, like 834 by 1194: a phone or a short window
              keeps the normal size, and has no strip, because it has no room for them beside the
              road.
            </p>
            <p className="oyl-muted">
              Power changes with every pedal stroke, so by default the game shows the average of the
              last 3 seconds, as most bike computers do. It is about a second behind a sudden
              change; Instant shows each reading as it arrives. Either way, the trainer, the
              recording and the ride’s totals use every reading as it arrives.
            </p>
          </>
        }
      >
        Ride HUD
      </SectionHeading>
      <fieldset className="oyl-hud-layout__group">
        <legend>Layout</legend>
        {HUD_ARRANGEMENTS.map((arrangement) => (
          <label key={arrangement} className="oyl-hud-layout__choice">
            <input
              type="radio"
              name="oyl-hud-arrangement"
              checked={(layout.arrangement ?? 'full') === arrangement}
              onChange={() => {
                keep({ ...layout, arrangement });
              }}
            />{' '}
            {HUD_ARRANGEMENT_LABELS[arrangement]}
          </label>
        ))}
      </fieldset>
      <fieldset className="oyl-hud-layout__group">
        <legend>Size of the numbers</legend>
        {HUD_TEXT_SIZES.map((size) => (
          <label key={size} className="oyl-hud-layout__choice">
            <input
              type="radio"
              name="oyl-hud-text-size"
              checked={layout.textSize === size}
              onChange={() => {
                keep({ ...layout, textSize: size });
              }}
            />{' '}
            {HUD_TEXT_SIZE_LABELS[size]}
          </label>
        ))}
      </fieldset>
      <fieldset className="oyl-hud-layout__group">
        <legend>Ride controls</legend>
        <label className="oyl-hud-layout__choice">
          <input
            type="checkbox"
            checked={chrome.autoHide}
            onChange={(event) => {
              keepChrome({ ...chrome, autoHide: event.currentTarget.checked });
            }}
          />{' '}
          {RIDE_CONTROLS_AUTO_HIDE_LABEL}
        </label>
      </fieldset>
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/**
 * The Ride HUD's four rarely changed choices — #3643: which panels it shows,
 * how power is shown, a Delivery round's layout and how the route panel is
 * drawn. Drawn inside the group's *Advanced* disclosure from the same
 * preference and the same `keep` as {@link HudLayoutPanel}, never a copy of
 * it. A group named by the Ride HUD's heading, because these choices are no
 * longer inside that section.
 */
function HudLayoutMore({
  layout,
  keep,
}: {
  readonly layout: HudLayoutPreference;
  readonly keep: (next: HudLayoutPreference) => void;
}): JSX.Element {
  return (
    <div className="oyl-hud-layout-more" role="group" aria-labelledby="oyl-hud-layout-heading">
      <fieldset className="oyl-hud-layout__group">
        <legend>Show</legend>
        {HUD_PANELS.map((panel) => (
          <label key={panel} className="oyl-hud-layout__choice">
            <input
              type="checkbox"
              checked={panelShown(layout, panel)}
              onChange={(event) => {
                const show = event.currentTarget.checked;
                keep({
                  ...layout,
                  hidden: show
                    ? layout.hidden.filter((each) => each !== panel)
                    : [...layout.hidden, panel],
                });
              }}
            />{' '}
            {HUD_PANEL_LABELS[panel]}
          </label>
        ))}
        <label className="oyl-hud-layout__choice">
          <input
            type="checkbox"
            checked={totalsStripChosen(layout)}
            onChange={(event) => {
              keep({ ...layout, totalsStrip: event.currentTarget.checked });
            }}
          />{' '}
          {HUD_TOTALS_STRIP_LABEL}
        </label>
        <label className="oyl-hud-layout__choice">
          <input
            type="checkbox"
            checked={climbCalloutChosen(layout)}
            onChange={(event) => {
              keep({ ...layout, climbCallout: event.currentTarget.checked });
            }}
          />{' '}
          {HUD_CLIMB_CALLOUT_LABEL}
        </label>
      </fieldset>
      <fieldset className="oyl-hud-layout__group">
        <legend>Power</legend>
        {HUD_POWER_VIEWS.map((view) => (
          <label key={view} className="oyl-hud-layout__choice">
            <input
              type="radio"
              name="oyl-hud-power-view"
              checked={powerView(layout) === view}
              onChange={() => {
                keep({ ...layout, power: view });
              }}
            />{' '}
            {HUD_POWER_VIEW_LABELS[view]}
          </label>
        ))}
      </fieldset>
      <fieldset className="oyl-hud-layout__group">
        <legend>During a Delivery round</legend>
        {HUD_DELIVERY_VIEWS.map((view) => (
          <label key={view} className="oyl-hud-layout__choice">
            <input
              type="radio"
              name="oyl-hud-delivery-view"
              checked={(deliveryEverything(layout) ? 'everything' : 'game') === view}
              onChange={() => {
                keep({ ...layout, delivery: view });
              }}
            />{' '}
            {HUD_DELIVERY_VIEW_LABELS[view]}
          </label>
        ))}
      </fieldset>
      <fieldset className="oyl-hud-layout__group">
        <legend>Route panel</legend>
        {HUD_ROUTE_VIEWS.map((view) => (
          <label key={view} className="oyl-hud-layout__choice">
            <input
              type="radio"
              name="oyl-hud-route-view"
              checked={(layout.route ?? 'full') === view}
              onChange={() => {
                keep({ ...layout, route: view });
              }}
            />{' '}
            {HUD_ROUTE_VIEW_LABELS[view]}
          </label>
        ))}
      </fieldset>
    </div>
  );
}

/**
 * #1433: what the Ride screen shows a rider was not asked about until now —
 * which of the four readings, and in which order. Ranked, because the Ride
 * screen's *Zoom* keeps the top two: the order is what decides what a zoomed
 * screen shows. Kept on this device (`ride/reading-choice.ts` says why).
 *
 * Each row is a checkbox and two buttons, *Up* and *Down*, rather than a drag:
 * a drag is not operable from a keyboard or a switch, and WCAG 2.2 SC 2.5.7
 * asks for a single-pointer way that is not one. The buttons at the ends stay
 * in the tab order and say they cannot move (`aria-disabled`). Each row is
 * keyed by its reading, so the button pressed moves with its row and keeps
 * the focus (React puts it back after the move). The last reading shown
 * cannot be turned off; the panel says so rather than leaving an empty screen.
 *
 * Since #3643 the choice is held by {@link RideScreenGroup}, which counts it
 * in the *Advanced* summary, and this panel draws from it and hands it back.
 */
function RideReadingsPanel({
  units,
  storage,
  choice,
  setChoice,
}: {
  readonly units: UnitSystem;
  readonly storage: PreferenceStorage | undefined;
  readonly choice: RideReadingsChoice;
  readonly setChoice: (next: RideReadingsChoice) => void;
}): JSX.Element {
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);
  const labels = presentationFor(units);

  function keep(next: RideReadingsChoice, said: string): void {
    setChoice(next);
    const kept = writeRideReadings(storage, next);
    setMessage({
      tone: kept ? 'success' : 'warning',
      text: `${said} ${kept ? ANNOUNCEMENTS_SAVED : ANNOUNCEMENTS_NOT_KEPT}`,
    });
  }

  function move(id: RideMetricId, by: -1 | 1): void {
    const next = moveReading(choice, id, by);
    if (next === choice) return;
    keep(next, rideReadingMoved(labels[id].label, next.order.indexOf(id) + 1, next.order.length));
  }

  const shown = chosenReadings(choice);
  return (
    <section className="oyl-panel oyl-ride-readings" aria-labelledby="oyl-ride-readings-heading">
      <SectionHeading
        level={3}
        id="oyl-ride-readings-heading"
        help={
          <p className="oyl-muted">
            The readings the Ride screen shows, top first. With Zoom pressed on the Ride screen it
            shows the top two, larger.
          </p>
        }
      >
        Ride screen readings
      </SectionHeading>
      <ol className="oyl-ride-readings__list">
        {choice.order.map((id, index) => {
          const label = labels[id].label;
          const on = shown.includes(id);
          return (
            <li key={id} className="oyl-ride-readings__row">
              <label>
                <input
                  type="checkbox"
                  checked={on}
                  onChange={(event) => {
                    const next = showReading(choice, id, event.currentTarget.checked);
                    if (next === choice) {
                      setMessage({ tone: 'warning', text: RIDE_READINGS_ONE_STAYS });
                      return;
                    }
                    keep(next, `${label} ${on ? 'hidden' : 'shown'}.`);
                  }}
                />{' '}
                {label}
              </label>
              {(
                [
                  [-1, 'Up', index === 0],
                  [1, 'Down', index === choice.order.length - 1],
                ] as const
              ).map(([by, word, atEnd]) => (
                <Button
                  key={word}
                  variant="secondary"
                  unavailable={atEnd}
                  onClick={() => {
                    move(id, by);
                  }}
                >
                  <VisuallyHidden>{`Move ${label} `}</VisuallyHidden>
                  {word}
                </Button>
              ))}
            </li>
          );
        })}
      </ol>
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/** #1433: said when a reading moves. ⚠️ Draft wording for the owner. */
export function rideReadingMoved(label: string, place: number, of: number): string {
  return `${label} is now ${String(place)} of ${String(of)}.`;
}

/** #1433: said when the last reading shown is unticked. ⚠️ Draft wording for the owner. */
export const RIDE_READINGS_ONE_STAYS =
  'At least one reading stays on the Ride screen. Tick another first to hide this one.';

/** What the Ride screen group is handed. */
export type RideScreenGroupProps = Pick<SettingsViewProps, 'units' | 'announcements'>;

/** What the *Advanced* summary says it holds — #3643. ⚠️ Draft wording for the owner. */
export const RIDE_SCREEN_ADVANCED_CONTAINS =
  'panels, power smoothing, the route panel and reading order';

/** The readings a device that never chose shows, in its order. */
const DEFAULT_READINGS = readRideReadings(undefined);

/**
 * How many of the choices under the group's *Advanced* differ from their
 * defaults — #3643, 0 to 5: Power, a Delivery round and the route panel one
 * each; the eight *Show* boxes one between them, against
 * `DEFAULT_HUD_LAYOUT`; and the readings one, for which are shown or their
 * order. The zoom is the Ride screen's own, not set here, and not counted.
 */
export function rideScreenAdvancedChanged(
  layout: HudLayoutPreference,
  readings: RideReadingsChoice,
): number {
  const show =
    HUD_PANELS.some(
      (panel) => panelShown(layout, panel) !== panelShown(DEFAULT_HUD_LAYOUT, panel),
    ) ||
    totalsStripChosen(layout) !== totalsStripChosen(DEFAULT_HUD_LAYOUT) ||
    climbCalloutChosen(layout) !== climbCalloutChosen(DEFAULT_HUD_LAYOUT);
  const readingsChanged =
    readings.order.join() !== DEFAULT_READINGS.order.join() ||
    chosenReadings(readings).join() !== chosenReadings(DEFAULT_READINGS).join();
  return [
    powerView(layout) !== powerView(DEFAULT_HUD_LAYOUT),
    deliveryEverything(layout) !== deliveryEverything(DEFAULT_HUD_LAYOUT),
    (layout.route ?? 'full') !== (DEFAULT_HUD_LAYOUT.route ?? 'full'),
    show,
    readingsChanged,
  ].filter(Boolean).length;
}

/**
 * Settings → Ride screen: the HUD's layout, then the readings the Ride screen
 * shows. Since #3643 the three choices most riders make are drawn first, and
 * the rest under one remembered *Advanced* disclosure. The HUD preference, the
 * ride controls' and the readings are each held ONCE, here, so the two halves
 * and the summary's changed count all read the same value.
 */
export function RideScreenGroup({ units, announcements }: RideScreenGroupProps): JSX.Element {
  const [storage] = useState(() => (announcements === undefined ? deviceStorage() : announcements));
  const [layout, setLayout] = useState<HudLayoutPreference>(() => readHudLayout(storage));
  // #2600: whether the ride controls hide until touched — its own key, which
  // the ride writes too (`ride-chrome-preference.ts` says why).
  const [chrome, setChrome] = useState<RideChromePreference>(() => readRideChrome(storage));
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);
  const [readings, setReadings] = useState(() => readRideReadings(storage));

  function keepChrome(next: RideChromePreference): void {
    setChrome(next);
    setMessage(
      writeRideChrome(storage, next)
        ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
        : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
    );
  }

  function keep(next: HudLayoutPreference): void {
    setLayout(next);
    setMessage(
      writeHudLayout(storage, next)
        ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
        : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
    );
  }

  return (
    <>
      {/* #2079: the ride HUD's layout, the size of its numbers and its controls. */}
      <HudLayoutPanel
        layout={layout}
        keep={keep}
        chrome={chrome}
        keepChrome={keepChrome}
        message={message}
      />

      {/* #3643: the rest, under one remembered disclosure. */}
      <AdvancedOptions
        id="settings-ride-screen"
        contains={RIDE_SCREEN_ADVANCED_CONTAINS}
        changed={rideScreenAdvancedChanged(layout, readings)}
        storage={storage}
      >
        {/* #2079: which panels the ride HUD shows, and how. */}
        <HudLayoutMore layout={layout} keep={keep} />

        {/* #1433: which readings the Ride screen shows, and in which order. */}
        <RideReadingsPanel
          units={units}
          storage={storage}
          choice={readings}
          setChoice={setReadings}
        />
      </AdvancedOptions>
    </>
  );
}
