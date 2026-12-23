// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Settings → Look and sound — #3642: the palette, the menus' sounds, the music,
 * the ride's sounds and the screen-reader announcements. Every section is
 * moved here from `views/SettingsView.tsx` unchanged.
 */

import { useState, type JSX } from 'react';

import { type UnitSystem } from '@onyourleft/store';

import { AdvancedOptions } from '../../design/AdvancedOptions';
import { KeptVisible } from '../../design/KeptVisible';
import { SectionHeading } from '../../design/SectionHelp';
import {
  THEME_CHOICES,
  chooseTheme,
  currentThemeChoice,
  deviceThemeStorage,
  type ThemeChoice,
  type ThemeStorage,
} from '../../design/theme-selection';
import { StatusMessage } from '../../design/StatusMessage';
import { distanceUnit } from '../../units/format';
import {
  DEFAULT_ANNOUNCEMENTS,
  DISTANCE_EVERY_CHOICES,
  climbLeadChoices,
  climbLeadIn,
  climbLeadText,
  INTERVAL_LEAD_CHOICES,
  POWER_EVERY_CHOICES,
  deviceStorage,
  readAnnouncementPreference,
  writeAnnouncementPreference,
  type AnnouncementPreference,
  type Every,
  type PreferenceStorage,
} from '../../game/hud/announce-preference';
import {
  DEFAULT_CUES,
  readCuePreference,
  steppedVolume,
  writeCuePreference,
  type CuePreference,
} from '../../game/cue-preference';
import { readMusicAndMaster, writeAudioBus, type BusSetting } from '../../game/audio-mix';
import type { CueOutput } from '../../game/audio-port';
import { sharedCueOutput } from '../../game/web-audio';
import {
  menuVolumeFromSlider,
  readMenuSoundPreference,
  writeMenuSoundPreference,
  type MenuSoundPreference,
} from '../../shell/menu-sound-preference';
import { ANNOUNCEMENTS_NOT_KEPT, ANNOUNCEMENTS_SAVED, type PanelMessage } from './shared';
import type { SettingsViewProps } from '../SettingsView';

/** Where the announcement choice is kept — on the screen, beside the switch (#699's review, N9). */
export const ANNOUNCEMENTS_STAY_HERE = 'Off unless you turn it on, and kept on this device only.';

/** What each palette choice is called, and what it means (#672). */
const THEME_CHOICE_TEXT: Readonly<
  Record<ThemeChoice, { readonly label: string; readonly detail: string }>
> = {
  device: {
    label: 'Match this device',
    detail: 'Light or dark as this device is set, and it changes when the device does.',
  },
  light: { label: 'Light', detail: 'Light, whatever this device is set to.' },
  dark: { label: 'Dark', detail: 'Dark, whatever this device is set to.' },
};

/** Said beside the choice: where it is kept. */
export const APPEARANCE_STAYS_HERE = 'Kept on this device only. The ride screen does not change.';

/** Said in Appearance's help: where a device that has never chosen starts (#992). */
export const APPEARANCE_STARTS_DARK = 'A device that has not chosen yet starts dark.';

/**
 * Light or dark — #672, the owner's ruling of 2026-09-27, and since #992 (the
 * owner's ruling of 2026-10-02) a device that has never chosen is DARK.
 *
 * ⚠️ **Three choices, as a segmented control of native radios (#668, #667),
 * and not a switch**: a switch has two states, and "follow the device" is the
 * third. Every choice's sentence is in the help, so the one for a
 * choice not made is still on the screen (#666: nothing is deleted).
 *
 * Applied at once, to this page, through the same rules the inline script
 * uses before the first paint (`design/theme-selection.ts`); a reload is then
 * painted in the chosen palette from its first frame. The ride's HUD is the
 * same in both palettes, which the sentence beside the control says.
 */
function AppearancePanel({ storage }: { readonly storage: ThemeStorage | undefined }): JSX.Element {
  const [choice, setChoice] = useState<ThemeChoice>(() => currentThemeChoice(document, storage));
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);

  function choose(next: ThemeChoice): void {
    setChoice(next);
    // The page follows what was CHOSEN even where the device would not keep
    // it — held on the page for its life, so a device change later does not
    // undo it — and the message says it will not survive a reload.
    const kept = chooseTheme(
      {
        document,
        localStorage: storage,
        matchMedia:
          typeof window.matchMedia === 'function' ? window.matchMedia.bind(window) : undefined,
      },
      next,
    );
    setMessage(
      kept
        ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
        : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
    );
  }

  return (
    <section className="oyl-panel" aria-labelledby="oyl-appearance-heading">
      {/* #1013: what the chosen palette means is the fieldset's description, in
        the section's help — behind its ⓘ since #1031. */}
      <SectionHeading
        level={3}
        id="oyl-appearance-heading"
        help={
          <>
            <p id="oyl-appearance-detail" className="oyl-muted">
              {THEME_CHOICE_TEXT[choice].detail}
            </p>
            <p className="oyl-muted">{APPEARANCE_STARTS_DARK}</p>
            <dl className="oyl-muted">
              {THEME_CHOICES.map((option) => (
                <div key={option}>
                  <dt>{THEME_CHOICE_TEXT[option].label}</dt>
                  <dd>{THEME_CHOICE_TEXT[option].detail}</dd>
                </div>
              ))}
            </dl>
          </>
        }
      >
        Appearance
      </SectionHeading>
      <fieldset className="oyl-segmented" aria-describedby="oyl-appearance-detail">
        <legend>Light or dark?</legend>
        <div className="oyl-segmented__options">
          {THEME_CHOICES.map((option) => (
            <label key={option} htmlFor={`oyl-theme-${option}`}>
              <input
                type="radio"
                id={`oyl-theme-${option}`}
                name="oyl-theme"
                value={option}
                checked={choice === option}
                onChange={() => {
                  choose(option);
                }}
              />{' '}
              {THEME_CHOICE_TEXT[option].label}
            </label>
          ))}
        </div>
      </fieldset>
      <p className="oyl-muted">{APPEARANCE_STAYS_HERE}</p>
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/**
 * Announcements for riding with a screen reader — #397, as #395 decided.
 *
 * ⚠️ **Off by default**, and every row has "never": WCAG 2.2 SC 2.2.2 (Level
 * A) requires the rider to control auto-updating information, and an
 * unasked-for live region interrupts. Kept on THIS DEVICE — assistive
 * technology is a property of the machine a rider sits at — so it needs no
 * store and is offered even where there is none.
 *
 * ⚠️ Not a speech engine: the sentences go into a live region in the ride
 * HUD, and the rider's own screen reader speaks them.
 *
 * Since #3644 this section is the switch, where the choice is kept, and the
 * status message; {@link AnnouncementIntervals} draws the four rows under the
 * group's *Advanced* disclosure. The preference is held once, in
 * {@link LookAndSoundGroup}.
 */
function AnnouncementsPanel({
  preference,
  save,
  message,
}: {
  readonly preference: AnnouncementPreference;
  readonly save: (next: AnnouncementPreference) => void;
  readonly message: PanelMessage | undefined;
}): JSX.Element {
  return (
    <section className="oyl-panel oyl-announce" aria-labelledby="oyl-announce-heading">
      <SectionHeading
        level={3}
        id="oyl-announce-heading"
        help={
          <p className="oyl-muted">
            During a ride in the trainer game, your screen reader is given a short sentence now and
            then — never more than one every few seconds, and nothing you have not chosen below.
          </p>
        }
      >
        Announcements
      </SectionHeading>
      <p className="oyl-muted">For riding with a screen reader.</p>
      <p>
        <label className="oyl-announce__switch">
          <input
            type="checkbox"
            role="switch"
            checked={preference.enabled}
            onChange={(event) => {
              save({ ...preference, enabled: event.currentTarget.checked });
            }}
          />{' '}
          Announce the ride to a screen reader
        </label>
      </p>
      {/*
        #699's review (N9): where the choice is kept stays on the screen, as
        "Your weight" keeps WEIGHT_WHERE_IT_GOES there; how the announcements behave
        is what is tucked. Since #3644 it is directly under the switch, outside
        the group's Advanced disclosure, where the intervals went.
      */}
      <KeptVisible>
        <p className="oyl-muted">{ANNOUNCEMENTS_STAY_HERE}</p>
      </KeptVisible>
      {/* #3644: outside the disclosure, so a change made inside it is still announced. */}
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/**
 * How often each announcement is spoken — #397's four rows, which #3644 moved
 * from under the switch to the group's *Advanced* disclosure: a rider who does
 * not use a screen reader met 22 radios that did nothing for them. Drawn from
 * the same preference and the same `save` as {@link AnnouncementsPanel}, and
 * drawn whether the switch is on or off, as before: a control that appeared
 * under a rider's finger would be worse than one that stays put. A group with
 * a name, so a screen reader meets what the four rows are for before their
 * legends; `.oyl-announce` as the section is, so the announcement rows'
 * target rule (`shell.browser.spec.ts` §"#397") still finds them.
 */
function AnnouncementIntervals({
  units,
  preference,
  save,
}: {
  readonly units: UnitSystem;
  readonly preference: AnnouncementPreference;
  readonly save: (next: AnnouncementPreference) => void;
}): JSX.Element {
  const unit = distanceUnit(units);
  return (
    <div
      className="oyl-announce oyl-announce__intervals"
      role="group"
      aria-label={ANNOUNCEMENT_INTERVALS_NAME}
    >
      <EveryChoice
        id="oyl-announce-power"
        label="Say your power"
        value={preference.powerEverySeconds}
        choices={POWER_EVERY_CHOICES}
        describe={(seconds) =>
          seconds < 60 ? `every ${String(seconds)} seconds` : `every ${String(seconds / 60)} min`
        }
        onChange={(powerEverySeconds) => {
          save({ ...preference, powerEverySeconds });
        }}
      />
      <EveryChoice
        id="oyl-announce-distance"
        label="Say the distance to go"
        value={preference.distanceEvery}
        choices={DISTANCE_EVERY_CHOICES}
        describe={(every) => `every ${String(every)} ${unit}`}
        onChange={(distanceEvery) => {
          save({ ...preference, distanceEvery });
        }}
      />
      <EveryChoice
        id="oyl-announce-interval"
        label="Say a workout's next block"
        value={preference.intervalLeadSeconds}
        choices={INTERVAL_LEAD_CHOICES}
        describe={(seconds) => `${String(seconds)} seconds before it starts`}
        onChange={(intervalLeadSeconds) => {
          save({ ...preference, intervalLeadSeconds });
        }}
      />
      <EveryChoice
        id="oyl-announce-climb"
        label="Say a climb ahead"
        // #399: stored in metres, labelled in the rider's own unit. #1440: and
        // offered in its own round steps, a stored step shown as the nearest.
        value={climbLeadIn(preference.climbLeadMetres, units)}
        choices={climbLeadChoices(units)}
        describe={(metres) => `${climbLeadText(metres, units)} before it starts`}
        onChange={(climbLeadMetres) => {
          save({ ...preference, climbLeadMetres });
        }}
      />
    </div>
  );
}

/** #3663: the words of the two workout sound switches. */
export const BLOCK_NOTES_LABEL = 'Two notes when a workout block changes';
/** #3664: the countdown notes' switch, under the block notes'. ⚠️ Draft wording for the owner. */
export const COUNTDOWN_LABEL = 'Three short notes before a block changes';
export const TONE_LABEL = 'Steady power tone during a workout';
export const TONE_DESCRIPTION =
  'A continuous tone that rises when your power is over the target and falls when it is ' +
  'under. Silent with no power reading.';
/**
 * #3765: read under the one switch in front AND with the tone's, inside
 * Advanced (`aria-describedby`), so it names both sounds rather than "These".
 */
export const SOUND_SWITCHES_NEED_MASTER =
  'The block-change notes, the countdown notes and the steady power tone play only while Play ' +
  'sounds during a ride is on.';
/**
 * #3765: the ride sounds' ⓘ says where the tone's switch is, since #3663 put
 * it first in the group's Advanced disclosure. ⚠️ Draft wording for the owner.
 */
export const TONE_HELP =
  'A steady tone during a workout that rises when your power is over the target and falls ' +
  'when it is under, off unless you turn it on with its switch under Advanced, at the end of ' +
  'Look and sound.';

/**
 * Sounds during a ride — #400. Off by default, kept on this device beside the
 * announcements.
 *
 * ⚠️ **The mute is not here, and that is deliberate**: it is on the ride's own
 * page (`game/SoundControls.tsx`) — on the game's HUD, and under a running
 * workout's *More* (#4589) — because WCAG 2.2 SC 1.4.2 needs a rider to be able
 * to stop the sound where it is playing. The volume is here AND there — set
 * once, adjusted mid-ride.
 *
 * ⚠️ Nothing here claims a sound is better than the screen — the research does
 * not establish that. The claim is only what each sound means.
 *
 * ## Each workout sound its own switch — #3663
 *
 * Under the master, the block-change notes (on by default) and the steady
 * power tone (off by default) each have a switch — and since #3664 the
 * countdown notes (on by default), whose switch is under the block notes'. Both are ALWAYS drawn and
 * always operable, whatever the master says — a control that appears under a
 * finger is worse than one that stays put — and with the master off one
 * sentence under them says when they play. That sentence and the tone's own
 * are the switches' descriptions (`aria-describedby`), so each is read with
 * its switch. The block notes' switch is here, under the volume; the tone's
 * is {@link ToneSwitch}, inside the group's one *Advanced* disclosure (#3644),
 * where a rarely changed option goes, and its "changed" count says when it is
 * on. The preference is held once, in {@link LookAndSoundGroup}, so both
 * switches read one value and write through one `save`, and the status message
 * stays here, outside the disclosure, so a change made inside it is still
 * announced. `game/audio-cues.ts` does the gating, not this panel.
 */
function SoundsPanel({
  preference,
  save,
  message,
}: {
  readonly preference: CuePreference;
  readonly save: (next: CuePreference) => void;
  readonly message: PanelMessage | undefined;
}): JSX.Element {
  return (
    <section className="oyl-panel oyl-announce oyl-sounds" aria-labelledby="oyl-sounds-heading">
      <SectionHeading
        level={3}
        id="oyl-sounds-heading"
        help={
          // #3765: where each switch really is — the block notes' under the
          // master, the tone's in the group's Advanced disclosure (#3663).
          <p className="oyl-muted">
            Four sounds during a ride, as well as anything your screen reader says. All four play
            only while Play sounds during a ride is on, and three have a switch of their own. Two
            rising notes when a workout block changes, on unless you turn them off with their switch
            below. Three short notes in the last three seconds of a workout block, on unless you
            turn them off with their switch below. {TONE_HELP} And one low note as each
            distance-to-go mark passes in the game. That note plays only with its spoken sentence,
            so it needs announcements turned on above, with &ldquo;Say the distance to go&rdquo; set
            to a distance. The tone is silent whenever there is no power reading.
          </p>
        }
      >
        Ride sounds
      </SectionHeading>
      <p className="oyl-muted">
        Off unless you turn it on; Mute sounds and the volume are in the trainer game, and under a
        workout&rsquo;s More.
      </p>
      <p>
        <label className="oyl-announce__switch">
          <input
            type="checkbox"
            role="switch"
            checked={preference.enabled}
            onChange={(event) => {
              save({ ...preference, enabled: event.currentTarget.checked });
            }}
          />{' '}
          Play sounds during a ride
        </label>
      </p>
      <p className="oyl-volume-row">
        <label htmlFor="oyl-sounds-volume">Sound volume</label>{' '}
        <input
          id="oyl-sounds-volume"
          type="range"
          min={0}
          max={100}
          step={10}
          value={Math.round(preference.volume * 100)}
          onChange={(event) => {
            const volume = steppedVolume(Number(event.currentTarget.value) / 100);
            if (volume !== undefined) save({ ...preference, volume });
          }}
        />
      </p>
      <div className="oyl-sounds__each">
        <label className="oyl-announce__switch oyl-sounds__switch oyl-sounds__switch--under">
          <input
            type="checkbox"
            role="switch"
            checked={preference.blockNotes}
            aria-describedby={preference.enabled ? undefined : 'oyl-sounds-need-master'}
            onChange={(event) => {
              save({ ...preference, blockNotes: event.currentTarget.checked });
            }}
          />{' '}
          {BLOCK_NOTES_LABEL}
        </label>
        {/* #3664: directly under the block notes', and like it always drawn. */}
        <label className="oyl-announce__switch oyl-sounds__switch oyl-sounds__switch--under">
          <input
            type="checkbox"
            role="switch"
            checked={preference.countdown}
            aria-describedby={preference.enabled ? undefined : 'oyl-sounds-need-master'}
            onChange={(event) => {
              save({ ...preference, countdown: event.currentTarget.checked });
            }}
          />{' '}
          {COUNTDOWN_LABEL}
        </label>
        {preference.enabled ? null : (
          <p id="oyl-sounds-need-master" className="oyl-muted">
            {SOUND_SWITCHES_NEED_MASTER}
          </p>
        )}
      </div>
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/**
 * The steady power tone's switch — #3663, inside the Look and sound group's
 * *Advanced* disclosure, as #3663's design said it belonged once #3644 added
 * the disclosure. Drawn and operable whatever the master says, as the block
 * notes' switch is; with the master off it is also described by
 * {@link SOUND_SWITCHES_NEED_MASTER}, which {@link SoundsPanel} draws under
 * the master. `.oyl-announce` so its checkbox takes the 24 px size and
 * `shell.browser.spec.ts` §"#397" measures it, and `.oyl-sounds` so the row
 * rule in `theme.css` §"#3663" holds it as it holds the block notes'.
 */
function ToneSwitch({
  preference,
  save,
}: {
  readonly preference: CuePreference;
  readonly save: (next: CuePreference) => void;
}): JSX.Element {
  return (
    <div className="oyl-announce oyl-sounds oyl-sounds__tone">
      <label className="oyl-announce__switch oyl-sounds__switch">
        <input
          type="checkbox"
          role="switch"
          checked={preference.tone}
          aria-describedby={
            preference.enabled
              ? 'oyl-sounds-tone-description'
              : 'oyl-sounds-tone-description oyl-sounds-need-master'
          }
          onChange={(event) => {
            save({ ...preference, tone: event.currentTarget.checked });
          }}
        />{' '}
        {TONE_LABEL}
      </label>
      <p id="oyl-sounds-tone-description" className="oyl-muted">
        {TONE_DESCRIPTION}
      </p>
    </div>
  );
}

/**
 * Sounds in the menus — #946. Off by default, kept on this device under its
 * own key (`shell/menu-sound-preference.ts`), with its own volume: turning
 * these on turns on nothing during a ride, and the ride's sounds above turn on
 * nothing here. They never play during a ride (`shell/menu-sounds.ts`).
 */
function MenuSoundsPanel({
  storage,
  output,
}: {
  readonly storage: PreferenceStorage | undefined;
  readonly output: CueOutput | undefined;
}): JSX.Element {
  const [preference, setPreference] = useState<MenuSoundPreference>(() =>
    readMenuSoundPreference(storage),
  );
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);

  function save(next: MenuSoundPreference): void {
    setPreference(next);
    setMessage(
      writeMenuSoundPreference(storage, next)
        ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
        : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
    );
    // #2056: the effects bus follows at once, on a graph already built.
    (output ?? sharedCueOutput()).applyMix();
  }

  return (
    <section className="oyl-panel oyl-menu-sounds" aria-labelledby="oyl-menu-sounds-heading">
      <SectionHeading
        level={3}
        id="oyl-menu-sounds-heading"
        help={
          <>
            <p className="oyl-muted">
              A short soft note when you press a link or a button in the menus, two rising notes
              when you confirm something and two falling notes when you go back. They play only when
              you press, never during a ride, and every press still shows its result on the screen.
            </p>
            <p className="oyl-muted">
              Off unless you turn it on, and separate from the sounds during a ride. Their volume is
              offered once they are on.
            </p>
          </>
        }
      >
        Menu sounds
      </SectionHeading>
      <p>
        <label className="oyl-announce__switch">
          <input
            type="checkbox"
            role="switch"
            checked={preference.enabled}
            onChange={(event) => {
              save({ ...preference, enabled: event.currentTarget.checked });
            }}
          />{' '}
          Play sounds in the menus
        </label>
      </p>
      {/*
        The volume once the sounds are on, straight after the switch that
        brought it — a slider for sounds that cannot play is one more stop in
        the tab order that does nothing. Kept, not reset, while they are off.
      */}
      {preference.enabled ? (
        <p className="oyl-volume-row">
          <label htmlFor="oyl-menu-sounds-volume">Menu sound volume</label>{' '}
          <input
            id="oyl-menu-sounds-volume"
            type="range"
            min={0}
            max={100}
            step={10}
            value={Math.round(preference.volume * 100)}
            onChange={(event) => {
              const volume = menuVolumeFromSlider(Number(event.currentTarget.value));
              if (volume !== undefined) save({ ...preference, volume });
            }}
          />
        </p>
      ) : null}
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/**
 * Music on the Home screen — #2056, and Home only since #4013 (the owner's
 * ruling of 2026-12-08). On by default (owner ruling 2 of 2026-11-03),
 * kept on this device in the mix itself (`game/audio-mix.ts`), because music
 * has no older key of its own. Its switch is the music bus's mute and its
 * slider the bus's volume: a rider who switches it off keeps the volume for
 * when they switch it back, as the two panels of sounds do.
 *
 * The header's *Mute all sound* silences it with everything else; this is the
 * way to silence music alone. It never plays during a ride (#2058), nor on
 * any screen but Home (#4013, `shell/menu-music.ts` §`heardHere`).
 */
function MusicPanel({
  storage,
  output,
}: {
  readonly storage: PreferenceStorage | undefined;
  readonly output: CueOutput | undefined;
}): JSX.Element {
  const [music, setMusic] = useState<BusSetting>(() => readMusicAndMaster(storage).music);
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);

  function save(next: BusSetting): void {
    setMusic(next);
    setMessage(
      writeAudioBus(storage, 'music', next)
        ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
        : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
    );
    // A loop already playing follows at once; with no graph yet, nothing starts.
    (output ?? sharedCueOutput()).applyMix();
  }

  return (
    <section className="oyl-panel oyl-music" aria-labelledby="oyl-music-heading">
      <SectionHeading
        level={3}
        id="oyl-music-heading"
        help={
          <p className="oyl-muted">
            A music loop on the Home screen, from your first press there. It fades out when you
            leave Home and never plays during a ride, and Mute all sound at the top of every menu
            screen silences it with every other sound.
          </p>
        }
      >
        Music
      </SectionHeading>
      <p>
        <label className="oyl-announce__switch">
          <input
            type="checkbox"
            role="switch"
            checked={!music.muted}
            onChange={(event) => {
              save({ ...music, muted: !event.currentTarget.checked });
            }}
          />{' '}
          Play music on the Home screen
        </label>
      </p>
      <p className="oyl-volume-row">
        <label htmlFor="oyl-music-volume">Music volume</label>{' '}
        <input
          id="oyl-music-volume"
          type="range"
          min={0}
          max={100}
          step={10}
          value={Math.round(music.volume * 100)}
          onChange={(event) => {
            const volume = steppedVolume(Number(event.currentTarget.value) / 100);
            if (volume !== undefined) save({ ...music, volume });
          }}
        />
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
 * One row: a choice of how often, or never — #1031.
 *
 * Chips rather than the `<select>` it was: every row is "never" and four or
 * five intervals, and #994's rule draws a single choice of more than three as
 * chips (`theme.css` §"CHIPS"), the kit colour's control. Still NATIVE radios
 * in a `fieldset` whose `legend` is the row's question, so the group has a
 * name, one tab stop and the platform's arrow keys, and the value written is
 * the one the select wrote: `'never'` or the stored number — the CLIMB row's
 * metres, though its label is in the rider's own unit (#399).
 */
function EveryChoice(props: {
  readonly id: string;
  readonly label: string;
  readonly value: Every;
  readonly choices: readonly number[];
  readonly describe: (value: number) => string;
  readonly onChange: (value: Every) => void;
}): JSX.Element {
  const options: readonly { readonly value: Every; readonly text: string }[] = [
    { value: 'never', text: 'never' },
    ...props.choices.map((choice) => ({ value: choice, text: props.describe(choice) })),
  ];
  return (
    <fieldset id={props.id} className="oyl-chips">
      <legend>{props.label}</legend>
      <div className="oyl-chips__options">
        {options.map((option) => {
          // `_` for `.`: an id like `…-distance-0.5` is not a CSS selector as written.
          const id = `${props.id}-${String(option.value).replaceAll('.', '_')}`;
          return (
            <label key={String(option.value)} htmlFor={id}>
              <input
                type="radio"
                id={id}
                name={props.id}
                value={String(option.value)}
                checked={props.value === option.value}
                onChange={() => {
                  props.onChange(option.value);
                }}
              />{' '}
              {option.text}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** What the Look and sound group is handed. */
export type LookAndSoundGroupProps = Pick<
  SettingsViewProps,
  'units' | 'announcements' | 'themeStorage' | 'soundOutput'
>;

/**
 * What the *Advanced* summary says it holds — #3644, and since #3663 the
 * steady power tone first. ⚠️ Draft wording for the owner.
 */
export const LOOK_AND_SOUND_ADVANCED_CONTAINS =
  'the steady power tone and how often each announcement is spoken';

/** The name of the group of four rows inside the disclosure — #3644. */
const ANNOUNCEMENT_INTERVALS_NAME = 'How often each announcement is spoken';

/**
 * How many of the four intervals differ from `DEFAULT_ANNOUNCEMENTS` — #3644,
 * 0 to 4. The values stored, which are what a ride reads: the climb row's
 * metres, though it is labelled in the rider's unit. The switch is not under
 * the disclosure and is not counted.
 */
export function announcementIntervalsChanged(preference: AnnouncementPreference): number {
  return (
    ['powerEverySeconds', 'distanceEvery', 'intervalLeadSeconds', 'climbLeadMetres'] as const
  ).filter((key) => preference[key] !== DEFAULT_ANNOUNCEMENTS[key]).length;
}

/**
 * Whether the steady power tone is not at its default — #3663, 0 or 1, for the
 * *Advanced* summary's count beside {@link announcementIntervalsChanged}.
 */
export function toneChanged(preference: CuePreference): number {
  return preference.tone === DEFAULT_CUES.tone ? 0 : 1;
}

/**
 * Settings → Look and sound: Appearance, Menu sounds, Music, Ride sounds,
 * Announcements, and since #3644 how often each announcement is spoken under
 * one remembered *Advanced* disclosure, last — since #3663 with the steady
 * power tone's switch first in it. The announcement preference and the ride
 * sounds' preference are each held here, once, so a switch, the rows and the
 * summary's count read one value and write through one `save`.
 */
export function LookAndSoundGroup({
  units,
  announcements,
  themeStorage,
  soundOutput,
}: LookAndSoundGroupProps): JSX.Element {
  const [storage] = useState(() => (announcements === undefined ? deviceStorage() : announcements));
  const [preference, setPreference] = useState<AnnouncementPreference>(() =>
    readAnnouncementPreference(storage),
  );
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);
  const [cues, setCues] = useState<CuePreference>(() => readCuePreference(storage));
  const [cueMessage, setCueMessage] = useState<PanelMessage | undefined>(undefined);

  function saveCues(next: CuePreference): void {
    setCues(next);
    setCueMessage(
      writeCuePreference(storage, next)
        ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
        : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
    );
    // #2056: the cue bus follows at once, on a graph already built.
    (soundOutput ?? sharedCueOutput()).applyMix();
  }

  function save(next: AnnouncementPreference): void {
    setPreference(next);
    const kept = writeAnnouncementPreference(storage, next);
    setMessage(
      kept
        ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
        : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
    );
  }

  return (
    <>
      <AppearancePanel storage={themeStorage === undefined ? deviceThemeStorage() : themeStorage} />

      {/*
        #946: the menus' own switch and volume — how the app answers the
        rider's own presses, apart from the ride's sounds below.
      */}
      <MenuSoundsPanel storage={storage} output={soundOutput} />

      {/*
          #2056: the music's own switch and volume, beside the menus' sounds —
          music plays on Home and nowhere else (#2058, #4013).
        */}
      <MusicPanel storage={storage} output={soundOutput} />

      <SoundsPanel preference={cues} save={saveCues} message={cueMessage} />

      <AnnouncementsPanel preference={preference} save={save} message={message} />

      {/*
        #3644: the four intervals, under one remembered disclosure, last; #3663:
        the steady power tone's switch first in it.
      */}
      <AdvancedOptions
        id="settings-look-and-sound"
        contains={LOOK_AND_SOUND_ADVANCED_CONTAINS}
        changed={toneChanged(cues) + announcementIntervalsChanged(preference)}
        storage={storage}
      >
        <ToneSwitch preference={cues} save={saveCues} />
        <AnnouncementIntervals units={units} preference={preference} save={save} />
      </AdvancedOptions>
    </>
  );
}
