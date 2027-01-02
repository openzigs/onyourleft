// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Settings → Games and world — #3642: the realistic world, the draft, and the
 * help in Delivery and the lap race. Every section is moved here from
 * `views/SettingsView.tsx` unchanged.
 */

import { useState, type JSX } from 'react';

import { KeptVisible } from '../../design/KeptVisible';
import { SectionHeading } from '../../design/SectionHelp';
import { StatusMessage } from '../../design/StatusMessage';
import { deviceStorage, type PreferenceStorage } from '../../game/hud/announce-preference';
import { readRealisticWorldChoice, writeRealisticWorldChoice } from '../../game/world-preference';
import {
  REALISTIC_DOWNLOAD_SIZE_TEXT,
  REALISTIC_RIDER_DOWNLOAD_SIZE_TEXT,
} from '../../game/realistic-assets';
import { readRealisticReport, realisticReportText } from '../../game/realistic-report';
import { readHolidayDecorations, writeHolidayDecorations } from '../../game/holiday-preference';
import { readDraftReadingChoice, writeDraftReadingChoice } from '../../game/draft-preference';
import { readSoloDraftChoice, writeSoloDraftChoice } from '../../game/solo-draft-preference';
import {
  OBSTACLE_SETTINGS,
  readDeliveryAssist,
  writeDeliveryAssist,
  type DeliveryAssist,
} from '../../game/delivery/assist-preference';
import {
  LAP_RACE_ASSIST_PARTS,
  readLapRaceAssist,
  writeLapRaceAssist,
  type LapRaceAssist,
} from '../../game/lap-race/assist-preference';
import { ANNOUNCEMENTS_NOT_KEPT, ANNOUNCEMENTS_SAVED, type PanelMessage } from './shared';
import type { SettingsViewProps } from '../SettingsView';

/**
 * What the Delivery choices touch (#1813): a privacy sentence, so it stays on
 * the screen under the controls, not behind the section's ⓘ (`SectionHelp`).
 */
export const DELIVERY_ASSIST_STAYS_HERE =
  'They change nothing on any other ride and nothing your trainer is sent. They are kept on this device only.';

/**
 * Which world the trainer game draws — #475, ADR 0026 D-3 and D-12: the
 * realistic world, offered to a rider now that its four layers have landed,
 * and **on by default since #3523** (ADR 0108, the owner's ruling of
 * 2026-11-29), so turning this off is how a rider chooses the standard world.
 *
 * ⚠️ **A device choice, not an athlete one** (`world-preference.ts`), and a
 * checkbox rather than a pair of radios: there are two worlds and one of them
 * is the default, so the switch reads as that default, on, and a rider turns
 * it off to keep the standard world on this device.
 *
 * ⚠️ **What happens offline is said HERE as well as on the ride**, because it
 * is a property of the choice: in a browser the realistic set is not in the
 * service worker's precache (D-7), so with no network a ride falls back to the
 * standard world. The route picker says it again, and the ride's stage says so
 * when it happens.
 */
function GameWorldPanel({
  storage,
}: {
  readonly storage: PreferenceStorage | undefined;
}): JSX.Element {
  const [chosen, setChosen] = useState(() => readRealisticWorldChoice(storage));
  // #2289: why the last realistic ride stepped down or left, read once.
  const [report] = useState(() => {
    const kept = readRealisticReport(storage);
    return kept === undefined ? undefined : realisticReportText(kept);
  });
  // #1622: on by default, in either world — only a stored "off" turns it off.
  const [decorated, setDecorated] = useState(() => readHolidayDecorations(storage));
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);
  // ⚠️ `oyl-announce` for its switch's declared 24×24 target (`theme.css`
  // §`.oyl-announce input[type='checkbox']`), as the Sounds panel carries it:
  // without it this checkbox was a browser's own ~13 px, under WCAG 2.2 SC
  // 2.5.8 — #475's review. `oyl-world` is the hook the tests find it by.
  return (
    <section className="oyl-panel oyl-announce oyl-world" aria-labelledby="oyl-world-heading">
      {/* #1013: the section keeps its switch, and what the two worlds are is its
        help — behind its ⓘ since #1031. */}
      <SectionHeading
        level={3}
        id="oyl-world-heading"
        help={
          <>
            <p className="oyl-muted">
              The trainer game draws the realistic world — photographic road, ground and sky,
              photoscanned trees and a modelled rider — unless you turn it off here for the standard
              one.
            </p>
            <p className="oyl-muted">
              It asks much more of the device. If the device gets too hot during a ride, the rest of
              that ride is in the standard world and the ride screen says so.
            </p>
            <p className="oyl-muted">
              In a browser the realistic world is downloaded when a ride starts —{' '}
              {REALISTIC_DOWNLOAD_SIZE_TEXT}. {REALISTIC_RIDER_DOWNLOAD_SIZE_TEXT} of that is
              downloaded earlier if you look at your rider in Settings. It is not kept on this
              device for use offline. With no network, or if it cannot be loaded, the ride is in the
              standard world instead and the ride screen says so. In the Android app it is already
              on the device.
            </p>
          </>
        }
      >
        Game world
      </SectionHeading>
      <p>
        <label className="oyl-announce__switch">
          <input
            type="checkbox"
            role="switch"
            checked={chosen}
            onChange={(event) => {
              const next = event.currentTarget.checked;
              setChosen(next);
              setMessage(
                writeRealisticWorldChoice(storage, next)
                  ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
                  : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
              );
            }}
          />{' '}
          Ride in the realistic world
        </label>
      </p>
      {/* #2289: what the last realistic ride's ladder read — the owner's
        diagnostic, and a rider's answer to "why did it go standard". Counts and
        milliseconds only: `realistic-report.ts` keeps no coordinate. One plain
        line; the figures behind a native "Details" disclosure (2026-11-07). */}
      {report === undefined ? null : (
        <div className="oyl-world__report">
          <p className="oyl-muted">{report.summary}</p>
          {report.details.length === 0 ? null : (
            <details className="oyl-world__report-details">
              <summary>Details</summary>
              {report.details.map((line) => (
                <p className="oyl-muted" key={line}>
                  {line}
                </p>
              ))}
            </details>
          )}
        </div>
      )}
      <p>
        <label className="oyl-announce__switch">
          <input
            type="checkbox"
            role="switch"
            checked={decorated}
            onChange={(event) => {
              const next = event.currentTarget.checked;
              setDecorated(next);
              setMessage(
                writeHolidayDecorations(storage, next)
                  ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
                  : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
              );
            }}
          />{' '}
          Holiday decorations
        </label>
      </p>
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/**
 * What the assisted Delivery setting says (#1813). Each number in it is a
 * constant in the module that applies it, and a test holds the sentence to
 * that constant: `throw.ts` §`ASSISTED_THROW_SCALE`, `obstacles.ts`
 * §`OBSTACLE_SPACING_METRES` and §`FEWER_OBSTACLES_KEEP_ONE_IN`.
 */
export const DELIVERY_ASSIST_TEXT = {
  // #3645: named as help, so a rider who wants it finds it.
  heading: 'Help in Delivery',
  about:
    'Delivery is a round of houses in the trainer game: you throw parcels to doorsteps as you ride past. These choices make a round easier.',
  stays: DELIVERY_ASSIST_STAYS_HERE,
  widerLabel: 'Wider throw windows',
  widerDetail:
    'A parcel counts from three times as far along the road from the doorstep, so you have longer to throw.',
  obstaclesLegend: 'Obstacles',
  obstacles: {
    normal: {
      label: 'As usual',
      detail: 'A bin, a trolley or a cone rolls across the road about every 250 metres.',
    },
    fewer: { label: 'Fewer', detail: 'Half as many: about one every 500 metres.' },
    none: { label: 'None', detail: 'Nothing rolls across the road.' },
  },
  noFailLabel: 'Keep missed houses on the round',
  noFailDetail: 'A house you miss stays on the next day’s round instead of dropping out.',
} as const satisfies {
  readonly [part: string]: unknown;
  readonly obstacles: Readonly<
    Record<(typeof OBSTACLE_SETTINGS)[number], { label: string; detail: string }>
  >;
};

/**
 * The assisted Delivery setting — #1813, the owner's ruling DL10: wider throw
 * windows, fewer or no obstacles, and no fail, so the throw's timing need not
 * be a barrier (WCAG 2.2 SC 2.2.1 is not leaned on for an exception).
 *
 * ⚠️ **A device choice**, as {@link GameWorldPanel}'s is
 * (`game/delivery/assist-preference.ts`). Two switches and a group of three
 * native radios. What each changes is its sentence in the section's help,
 * behind its ⓘ (#1031), and each control is described by that sentence
 * through `aria-describedby`, so a screen reader reads what it changes as well
 * as its name — as {@link AppearancePanel}'s group is. The group's
 * description is the chosen option's own sentence, and every option's is in
 * the help, so the ones not chosen are still on the screen (#666).
 *
 * In *You and your bike*, after the kit, and not in *The ride*: there it made
 * that card 2.25× *Your words* beside it on the CI runner's landscape tablet,
 * over #1026's balance rule (`sections.browser.spec.ts`
 * §`ROW_BALANCE_LIMIT`). The sentences are in the help, as the other game
 * panels' are, rather than under each control.
 *
 * The switches take the announcement switch's 24×24 target from `theme.css`
 * by this section's own class, `oyl-delivery-assist`, which is also the
 * tests' hook: `.oyl-announce` is how the announcement tests find their own
 * controls.
 */
function DeliveryAssistPanel({
  storage,
}: {
  readonly storage: PreferenceStorage | undefined;
}): JSX.Element {
  const [assist, setAssist] = useState<DeliveryAssist>(() => readDeliveryAssist(storage));
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);
  function keep(next: DeliveryAssist): void {
    setAssist(next);
    setMessage(
      writeDeliveryAssist(storage, next)
        ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
        : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
    );
  }
  const text = DELIVERY_ASSIST_TEXT;
  return (
    <section
      className="oyl-panel oyl-delivery-assist"
      aria-labelledby="oyl-delivery-assist-heading"
    >
      <SectionHeading
        level={3}
        id="oyl-delivery-assist-heading"
        help={
          <>
            <p className="oyl-muted">{text.about}</p>
            <dl className="oyl-muted">
              <div>
                <dt>{text.widerLabel}</dt>
                <dd id="oyl-delivery-wider-detail">{text.widerDetail}</dd>
              </div>
              {/* #666: every obstacle choice's sentence, the ones not chosen too. */}
              {OBSTACLE_SETTINGS.map((option) => (
                <div key={option}>
                  <dt>
                    {text.obstaclesLegend}: {text.obstacles[option].label}
                  </dt>
                  <dd id={`oyl-delivery-obstacles-${option}-detail`}>
                    {text.obstacles[option].detail}
                  </dd>
                </div>
              ))}
              <div>
                <dt>{text.noFailLabel}</dt>
                <dd id="oyl-delivery-no-fail-detail">{text.noFailDetail}</dd>
              </div>
            </dl>
          </>
        }
      >
        {text.heading}
      </SectionHeading>
      <p>
        <label className="oyl-announce__switch">
          <input
            type="checkbox"
            role="switch"
            checked={assist.widerWindows}
            aria-describedby="oyl-delivery-wider-detail"
            onChange={(event) => {
              keep({ ...assist, widerWindows: event.currentTarget.checked });
            }}
          />{' '}
          {text.widerLabel}
        </label>
      </p>
      <fieldset
        className="oyl-segmented"
        aria-describedby={`oyl-delivery-obstacles-${assist.obstacles}-detail`}
      >
        <legend>{text.obstaclesLegend}</legend>
        <div className="oyl-segmented__options">
          {OBSTACLE_SETTINGS.map((option) => (
            <label key={option} htmlFor={`oyl-delivery-obstacles-${option}`}>
              <input
                type="radio"
                id={`oyl-delivery-obstacles-${option}`}
                name="oyl-delivery-obstacles"
                value={option}
                checked={assist.obstacles === option}
                onChange={() => {
                  keep({ ...assist, obstacles: option });
                }}
              />{' '}
              {text.obstacles[option].label}
            </label>
          ))}
        </div>
      </fieldset>
      <p>
        <label className="oyl-announce__switch">
          <input
            type="checkbox"
            role="switch"
            checked={assist.noFail}
            aria-describedby="oyl-delivery-no-fail-detail"
            onChange={(event) => {
              keep({ ...assist, noFail: event.currentTarget.checked });
            }}
          />{' '}
          {text.noFailLabel}
        </label>
      </p>
      <KeptVisible>
        <p className="oyl-muted">{text.stays}</p>
      </KeptVisible>
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/**
 * What the lap race's assisted setting says — #1905. ⚠️ Draft wording for the
 * owner's approval, as "Lap race" itself is (ADR 0060 D-1.1: the mode's name
 * is the owner's). Each part's sentence says what it changes.
 */
export const LAP_RACE_ASSIST_TEXT = {
  // #3645: named as help, as Delivery's is.
  heading: 'Help in a lap race',
  about:
    'A lap race is a race of laps against bots in the trainer game, with items to pick up round the lap. These choices make a race easier.',
  stays: DELIVERY_ASSIST_STAYS_HERE,
  parts: {
    itemsOff: {
      label: 'Race without items',
      detail: 'There are no items to pick up, and nothing can knock you back.',
    },
    autoUse: {
      label: 'Use items straight away',
      detail: 'An item you pick up is used at once, so you never need to press for it.',
    },
    noKnockBack: {
      label: 'Nothing knocks me back',
      detail:
        'A gust or a puddle that would knock you back does nothing to you. Your own items still work.',
    },
    gentlerBots: {
      label: 'Gentler bots',
      detail:
        'Every bot rides one level easier than the one you choose. The easiest stays the easiest.',
    },
  },
} as const satisfies {
  readonly [part: string]: unknown;
  readonly parts: Readonly<
    Record<(typeof LAP_RACE_ASSIST_PARTS)[number], { label: string; detail: string }>
  >;
};

/**
 * The lap race's assisted setting — #1905, on {@link DeliveryAssistPanel}'s
 * pattern: four switches, each described through `aria-describedby` by its
 * sentence in the section's help, behind its ⓘ (#1031), and the privacy
 * sentence kept on the screen under them (#666). A device choice
 * (`game/lap-race/assist-preference.ts`), kept the moment it is changed.
 *
 * The switches take the announcement switch's 24×24 target from `theme.css`
 * by this section's own class, `oyl-lap-race-assist`, which is also the
 * tests' hook.
 */
function LapRaceAssistPanel({
  storage,
}: {
  readonly storage: PreferenceStorage | undefined;
}): JSX.Element {
  const [assist, setAssist] = useState<LapRaceAssist>(() => readLapRaceAssist(storage));
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);
  function keep(next: LapRaceAssist): void {
    setAssist(next);
    setMessage(
      writeLapRaceAssist(storage, next)
        ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
        : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
    );
  }
  const text = LAP_RACE_ASSIST_TEXT;
  return (
    <section
      className="oyl-panel oyl-lap-race-assist"
      aria-labelledby="oyl-lap-race-assist-heading"
    >
      <SectionHeading
        level={3}
        id="oyl-lap-race-assist-heading"
        help={
          <>
            <p className="oyl-muted">{text.about}</p>
            <dl className="oyl-muted">
              {LAP_RACE_ASSIST_PARTS.map((part) => (
                <div key={part}>
                  <dt>{text.parts[part].label}</dt>
                  <dd id={`oyl-lap-race-${part}-detail`}>{text.parts[part].detail}</dd>
                </div>
              ))}
            </dl>
          </>
        }
      >
        {text.heading}
      </SectionHeading>
      {LAP_RACE_ASSIST_PARTS.map((part) => (
        <p key={part}>
          <label className="oyl-announce__switch">
            <input
              type="checkbox"
              role="switch"
              checked={assist[part]}
              aria-describedby={`oyl-lap-race-${part}-detail`}
              onChange={(event) => {
                keep({ ...assist, [part]: event.currentTarget.checked });
              }}
            />{' '}
            {text.parts[part].label}
          </label>
        </p>
      ))}
      <KeptVisible>
        <p className="oyl-muted">{text.stays}</p>
      </KeptVisible>
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/**
 * Settings' one *Draft* section — #3645: two switches under one heading, each
 * its own preference with its own key and its own status message, and one ⓘ
 * holding both switches' help in the order the two sections had it, the second
 * part led in by "On a ride on your own:" where its heading was. The two
 * preferences are NOT merged: {@link DraftReadingSwitch} is what a ride shows
 * and says, {@link SoloDraftSwitch} the physics of a solo ride.
 *
 * The `oyl-announce` class for the switches' 24×24 target, as
 * {@link GameWorldPanel} carries it; `oyl-draft-reading` and `oyl-solo-draft`
 * are the tests' hooks, the section and the second switch's part.
 */
function DraftPanel({ storage }: { readonly storage: PreferenceStorage | undefined }): JSX.Element {
  return (
    <section
      className="oyl-panel oyl-announce oyl-draft-reading"
      aria-labelledby="oyl-draft-reading-heading"
    >
      <SectionHeading
        level={3}
        id="oyl-draft-reading-heading"
        help={
          <>
            <p className="oyl-muted">
              Riding close behind another rider in a room takes less effort, as on the road. With
              this on, the ride screen shows how much of your air resistance the draft is taking
              away, as a percentage, and a bar up to the most any draft can give. On a climb the
              number is small because there is little air to push; that is not a fault.
            </p>
            <p className="oyl-muted">
              If spoken announcements are on, you also hear when you go into the draft and out of
              it. Turning this off changes only what you see and hear: whether a room drafts is
              chosen by whoever made it.
            </p>
            <p className="oyl-muted">
              On a ride on your own, this also shows the draft from the pacer and your best, when
              you ride behind them. That draft is never spoken.
            </p>
            {/* #3645: where "Draft on your own" was a heading of its own. ⚠️ Draft wording. */}
            <p className="oyl-muted">
              <strong>{SOLO_DRAFT_LEAD_IN}</strong>
            </p>
            <p className="oyl-muted">
              On a ride on your own, riding close behind the pacer or your best takes less effort,
              as behind another rider on the road. Neither of them gets anything from you. A result
              against your best that you rode partly in its draft says so.
            </p>
            <p className="oyl-muted">
              In a lap race against bots, you and the bots draft each other in the same way, and
              turning this off turns the draft off for every racer.
            </p>
            <p className="oyl-muted">
              Turn this off to ride on your own with no draft at all, as before. It changes nothing
              in a room. Your trainer is never sent a draft, only the gradient of the road you are
              on.
            </p>
          </>
        }
      >
        Draft
      </SectionHeading>

      {/* #787: whether a ride in a room shows and says this rider's draft. */}
      <DraftReadingSwitch storage={storage} />

      {/* #2425: whether a solo ride drafts behind the pacer and your own best. */}
      <SoloDraftSwitch storage={storage} />
    </section>
  );
}

/** #3645: what leads in the second part of the Draft help. ⚠️ Draft wording for the owner. */
export const SOLO_DRAFT_LEAD_IN = 'On a ride on your own:';

/**
 * Whether a ride in a room shows and says this rider's draft — #787,
 * ADR 0038 D-5 binding #327's indicator criteria, as the owner amended them on
 * 2026-10-15: **on by default, one rider setting**. `game/draft-preference.ts`
 * says why it is not the room's switch. Its own state, key and message, in
 * {@link DraftPanel} since #3645.
 */
function DraftReadingSwitch({
  storage,
}: {
  readonly storage: PreferenceStorage | undefined;
}): JSX.Element {
  const [shown, setShown] = useState(() => readDraftReadingChoice(storage));
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);
  return (
    <>
      <p>
        <label className="oyl-announce__switch">
          <input
            type="checkbox"
            role="switch"
            checked={shown}
            onChange={(event) => {
              const next = event.currentTarget.checked;
              setShown(next);
              setMessage(
                writeDraftReadingChoice(storage, next)
                  ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
                  : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
              );
            }}
          />{' '}
          Show my draft
        </label>
      </p>
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </>
  );
}

/**
 * Whether a solo ride drafts the rider behind the bot pacer and their own best
 * — #2425, ADR 0066 D-6: **the physics**, on by default, one device setting,
 * and not {@link DraftReadingSwitch}'s, which decides only what is shown.
 * `game/solo-draft-preference.ts` says why. Its own state, key and message,
 * the second switch of {@link DraftPanel} since #3645; `oyl-solo-draft` is
 * the tests' hook.
 */
function SoloDraftSwitch({
  storage,
}: {
  readonly storage: PreferenceStorage | undefined;
}): JSX.Element {
  const [drafted, setDrafted] = useState(() => readSoloDraftChoice(storage));
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);
  return (
    <div className="oyl-solo-draft">
      <p>
        <label className="oyl-announce__switch">
          <input
            type="checkbox"
            role="switch"
            checked={drafted}
            onChange={(event) => {
              const next = event.currentTarget.checked;
              setDrafted(next);
              setMessage(
                writeSoloDraftChoice(storage, next)
                  ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
                  : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
              );
            }}
          />{' '}
          Draft behind the pacer and your best
        </label>
      </p>
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </div>
  );
}

/** What the Games and world group is handed. */
export type GamesAndWorldGroupProps = Pick<SettingsViewProps, 'announcements'>;

/**
 * Settings → Games and world: the world, the draft (since #3645 one section
 * with both its switches), then help in Delivery and help in a lap race, last.
 */
export function GamesAndWorldGroup({ announcements }: GamesAndWorldGroupProps): JSX.Element {
  return (
    <>
      <GameWorldPanel storage={announcements === undefined ? deviceStorage() : announcements} />

      {/* #787 and #2425: what a ride shows of the draft, and whether a solo ride drafts. */}
      <DraftPanel storage={announcements === undefined ? deviceStorage() : announcements} />

      {/* #1813: how the rider plays Delivery. */}
      <DeliveryAssistPanel
        storage={announcements === undefined ? deviceStorage() : announcements}
      />

      {/* #1905: how the rider races the lap race, beside how they play Delivery. */}
      <LapRaceAssistPanel storage={announcements === undefined ? deviceStorage() : announcements} />
    </>
  );
}
