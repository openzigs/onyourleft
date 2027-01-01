// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The screen a rider chooses their units on (#238).
 *
 * The cases that matter are the two failure shapes, not the happy path:
 *
 * - **The choice is told to the store before it is told to the screen.** A view
 *   that switched to miles and then failed to persist would show a rider miles
 *   until they reloaded and kilometres afterwards, with nothing saying which is
 *   real.
 * - **The current choice is visible.** #238 is explicit that a default must not
 *   be a silent guess, so the selected radio *is* the setting rather than a
 *   separate label that could drift from it.
 */

import type {
  AthleteId,
  AthleteRecord,
  BicyclePaint,
  KitColour,
  UnitSystem,
} from '@onyourleft/store';
import { KIT_COLOURS } from '@onyourleft/store';
import { athleteId } from '@onyourleft/store';
import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';

import { kilograms, KILOGRAMS_PER_POUND } from '@onyourleft/domain';

import { DEFAULT_RIDER_MASS_KILOGRAMS, MASS_REFUSAL } from '../athlete/mass';
import type { AthleteMassPort } from '../athlete/store-port';
import {
  activateWithKeyboard,
  mount,
  queryAll,
  settle,
  submitForm,
  typeInto,
  typeIntoTextArea,
} from '../testing/mount';
import { GOALS_KEY } from '@onyourleft/store';
import { unixSeconds } from '@onyourleft/domain';
import type { MaskedWordsPort } from '../athlete/masked-words-port';
import { RIDER_TEXT_KEPT_VISIBLE } from '../rider-text/disclosure';
import { RIDER_TEXT_DISCLOSURE_ID } from '../rider-text/RiderTextDisclosure';
import type { RiderTextPort } from '../rider-text/rider-text-port';
import { memoryRiderText } from '../rider-text/testing';
import type { UnitsPort } from '../units/store-port';

import {
  MASS_CLEARED,
  MASS_NO_ATHLETE,
  MASS_NO_STORE,
  MASS_SAVED,
  SettingsView,
  UNITS_NO_ATHLETE,
  UNITS_NO_STORE,
  UNITS_SAVED,
  ANNOUNCEMENTS_NOT_KEPT,
  ANNOUNCEMENTS_SAVED,
  APPEARANCE_STARTS_DARK,
  KIT_NO_ATHLETE,
  KIT_KEPT,
  KIT_NO_STORE,
  KIT_SAVED,
  APPEARANCE_STAYS_HERE,
  ANNOUNCEMENTS_STAY_HERE,
  SOLO_DRAFT_LEAD_IN,
  THRESHOLDS_ARE_ON_ANALYSIS,
  THRESHOLDS_LINK_TEXT,
  BLOCK_NOTES_LABEL,
  COUNTDOWN_LABEL,
  SOUND_SWITCHES_NEED_MASTER,
  TONE_HELP,
  TONE_LABEL,
  assumedWeightStart,
} from './SettingsView';
import { hrefFor, routeById } from '../shell/routes';
import type { AthleteBicyclePaintPort } from '../athlete/bicycle-paint-port';
import type { AthleteKitColourPort } from '../athlete/kit-colour-port';
import { BICYCLE_WORDS } from './settings/BicyclePanel';
import { EVERYTHING_OFFERED } from '../shell/offered';
import { SETTINGS_GROUP_IDS, SETTINGS_GROUPS, type SettingsGroupId } from './settings/groups';
import { KIT_PALETTE } from '../game/bicycle';
import {
  THEME_OVERRIDE_ATTRIBUTE,
  THEME_STORAGE_KEY,
  type ThemeStorage,
} from '../design/theme-selection';
import {
  DEFAULT_ANNOUNCEMENTS,
  readAnnouncementPreference,
  writeAnnouncementPreference,
  type PreferenceStorage,
} from '../game/hud/announce-preference';
import { DEFAULT_CUES, readCuePreference } from '../game/cue-preference';
import { readRealisticWorldChoice } from '../game/world-preference';
import { writeRealisticReport } from '../game/realistic-report';
import { DRAFT_READING_STORAGE_KEY, readDraftReadingChoice } from '../game/draft-preference';
import { readSoloDraftChoice } from '../game/solo-draft-preference';
import { OSM_ATTRIBUTION, readBasemapConfig, type BasemapConfig } from '../map/basemap';
import { MAP_TILES_STORAGE_KEY, readMapTilesChoice } from '../map/tiles-preference';
import { readRoutingGraphConfig, type RoutingGraphConfig } from '../routing/browser-graph';

const OWNER = athleteId('local');

interface Recorded {
  readonly port: UnitsPort;
  readonly writes: { id: AthleteId; units: UnitSystem }[];
}

function recordingPort(options: { readonly fail?: string } = {}): Recorded {
  const writes: { id: AthleteId; units: UnitSystem }[] = [];
  return {
    writes,
    port: {
      athleteId: OWNER,
      store: {
        setAthleteUnits: (id, units): Promise<AthleteRecord | undefined> => {
          if (options.fail !== undefined) {
            return Promise.reject(new Error(options.fail));
          }
          writes.push({ id, units });
          return Promise.resolve({
            id,
            displayName: 'You',
            createdAt: 0 as AthleteRecord['createdAt'],
            units,
          });
        },
      },
    },
  };
}

/**
 * The UNITS radios. ⚠️ Scoped by name since #623 put a second radio group — the
 * kit colour — on this screen; `kitRadios` below reads that one.
 */
function radios(container: HTMLElement): HTMLInputElement[] {
  return queryAll<HTMLInputElement>(container, 'input[type="radio"][name="oyl-units"]');
}

describe('SettingsView', () => {
  it('shows the current choice rather than implying it', async () => {
    const { port } = recordingPort();
    const mounted = await mount(
      <SettingsView
        selection="you"
        port={port}
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
      />,
    );

    const chosen = radios(mounted.container).filter((radio) => radio.checked);
    expect(chosen).toHaveLength(1);
    expect(chosen[0]?.value).toBe('metric');
    mounted.unmount();
  });

  it('shows imperial as the current choice when that is what is stored', async () => {
    const { port } = recordingPort();
    const mounted = await mount(
      <SettingsView
        selection="you"
        port={port}
        units="imperial"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
      />,
    );

    expect(radios(mounted.container).find((radio) => radio.checked)?.value).toBe('imperial');
    mounted.unmount();
  });

  it('names both units in words, so neither has to be guessed at', async () => {
    const { port } = recordingPort();
    const mounted = await mount(
      <SettingsView
        selection="you"
        port={port}
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
      />,
    );

    const text = mounted.container.textContent ?? '';
    expect(text).toContain('Kilometres');
    expect(text).toContain('Miles');
    mounted.unmount();
  });

  it('draws the choice as a segmented control of native radios, with a visible legend (#668)', async () => {
    const { port } = recordingPort();
    const mounted = await mount(
      <SettingsView
        selection="you"
        port={port}
        units="imperial"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
      />,
    );

    const group = mounted.container.querySelector('fieldset.oyl-segmented');
    expect(group, 'the units choice is not a segmented control').not.toBeNull();
    expect(group?.querySelector(':scope > legend')?.textContent).toBe(
      'Which units do you ride in?',
    );
    // Each segment is a label wrapping its own native radio, which is what the
    // stylesheet draws and what gives the 44 px row.
    const segments = [...(group?.querySelectorAll('.oyl-segmented__options > label') ?? [])];
    expect(segments.map((label) => label.textContent?.trim())).toEqual(['Kilometres', 'Miles']);
    for (const segment of segments) {
      expect(segment.querySelector(':scope > input[type="radio"]')).not.toBeNull();
    }
    // The chosen option's meaning is said, and the group points at it.
    const detail = document.getElementById(group?.getAttribute('aria-describedby') ?? '');
    expect(detail?.textContent).toBe('Distance in mi, speed in mph, climbing in ft.');
    mounted.unmount();
  });

  it('writes the choice to the store, scoped to the athlete', async () => {
    const { port, writes } = recordingPort();
    const mounted = await mount(
      <SettingsView
        selection="you"
        port={port}
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
      />,
    );

    radios(mounted.container)
      .find((radio) => radio.value === 'imperial')
      ?.click();
    await settle();

    expect(writes).toEqual([{ id: OWNER, units: 'imperial' }]);
    mounted.unmount();
  });

  it('tells the shell only after the store has answered', async () => {
    // The ordering is the assertion. A view that called `onUnitsChange` first
    // would leave a rider looking at miles that were never written.
    const order: string[] = [];
    const port: UnitsPort = {
      athleteId: OWNER,
      store: {
        setAthleteUnits: async (id, units): Promise<AthleteRecord | undefined> => {
          await Promise.resolve();
          order.push('stored');
          // ⚠️ A **record**, not `undefined`. `undefined` is the store's answer
          // for "there is no such athlete", i.e. nothing was written, and the
          // case below is what asserts that. A fake returning it here would
          // have made this test assert an ordering that never happens.
          return { id, displayName: 'You', createdAt: 0 as AthleteRecord['createdAt'], units };
        },
      },
    };
    const mounted = await mount(
      <SettingsView
        selection="you"
        port={port}
        units="metric"
        onUnitsChange={() => {
          order.push('told');
        }}
        onRiderMassChange={() => undefined}
      />,
    );

    radios(mounted.container)
      .find((radio) => radio.value === 'imperial')
      ?.click();
    await settle();

    expect(order).toEqual(['stored', 'told']);
    mounted.unmount();
  });

  it('does not tell the shell when the write failed, and says what went wrong', async () => {
    const { port } = recordingPort({ fail: 'site data is blocked' });
    let told = 0;
    const mounted = await mount(
      <SettingsView
        selection="you"
        port={port}
        units="metric"
        onUnitsChange={() => {
          told += 1;
        }}
        onRiderMassChange={() => undefined}
      />,
    );

    radios(mounted.container)
      .find((radio) => radio.value === 'imperial')
      ?.click();
    await settle();

    expect(told).toBe(0);
    expect(mounted.container.textContent).toContain('site data is blocked');
    mounted.unmount();
  });

  it('does not tell the shell when the store wrote nothing, and says so', async () => {
    // ⚠️ The defect this case exists for: `setAthleteUnits` answers `undefined`
    // for "there is no such athlete" and does **not** throw, so a caller that
    // only catches sees a resolved promise. `main.tsx` builds the port
    // unconditionally while `renderAfterAthlete` swallows a failed
    // `ensureLocalAthlete`, so this is a start-up state a rider can reach: the
    // screen would flip every other screen to miles, say "Saved", and be back
    // in kilometres on the next reload.
    let told = 0;
    const port: UnitsPort = {
      athleteId: OWNER,
      store: { setAthleteUnits: () => Promise.resolve(undefined) },
    };
    const mounted = await mount(
      <SettingsView
        selection="you"
        port={port}
        units="metric"
        onUnitsChange={() => {
          told += 1;
        }}
        onRiderMassChange={() => undefined}
      />,
    );

    radios(mounted.container)
      .find((radio) => radio.value === 'imperial')
      ?.click();
    await settle();

    expect(told).toBe(0);
    const text = mounted.container.textContent ?? '';
    expect(text).toContain(UNITS_NO_ATHLETE);
    expect(text).not.toContain(UNITS_SAVED);
    mounted.unmount();
  });

  it('confirms a save, so the rider knows it stuck', async () => {
    const { port } = recordingPort();
    const mounted = await mount(
      <SettingsView
        selection="you"
        port={port}
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
      />,
    );

    radios(mounted.container)
      .find((radio) => radio.value === 'imperial')
      ?.click();
    await settle();

    expect(mounted.container.textContent).toContain(UNITS_SAVED);
    mounted.unmount();
  });

  it('does not write when the rider picks what is already chosen', async () => {
    const { port, writes } = recordingPort();
    const mounted = await mount(
      <SettingsView
        selection="you"
        port={port}
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
      />,
    );

    radios(mounted.container)
      .find((radio) => radio.value === 'metric')
      ?.click();
    await settle();

    expect(writes).toEqual([]);
    mounted.unmount();
  });

  it('offers no control at all where there is nothing to write to, and explains', async () => {
    // ⚠️ Absent rather than disabled: a disabled control leaves the tab order,
    // so a keyboard user never reaches it and never hears why.
    const mounted = await mount(
      <SettingsView
        selection="you"
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
      />,
    );

    expect(radios(mounted.container)).toEqual([]);
    expect(mounted.container.textContent).toContain(UNITS_NO_STORE);
    mounted.unmount();
  });

  it('says the choice does not reach a stored ride or an exported file', async () => {
    // #238's fourth criterion, said to the rider rather than only asserted in
    // `packages/store`: somebody about to send a file to a coach should not
    // have to guess whether their display setting went with it.
    const { port } = recordingPort();
    const mounted = await mount(
      <SettingsView
        selection="you"
        port={port}
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
      />,
    );

    const text = mounted.container.textContent ?? '';
    expect(text).toContain('unaffected');
    expect(text).toMatch(/FIT, GPX or TCX/);
    mounted.unmount();
  });
});

/**
 * The weight box (#325).
 *
 * ⚠️ **This is the half that makes the game's new read of `AthleteRecord.mass`
 * mean anything.** The field had been on the row since schema 6 with two
 * readers and no writer; a fix that added a third reader and no writer would
 * have been the same defect with more code in it.
 *
 * The cases that matter are the same two shapes as the units panel above, plus
 * one that is specific to a quantity rather than a preference: **the box is in
 * the rider's units and the store's is not**, so a value that survived a switch
 * from kilometres to miles unconverted would sit under a `lb` label reading
 * 2.2 times light, and be entirely plausible.
 */
function massPort(options: { readonly answer?: 'none' | 'throw' } = {}): {
  readonly port: AthleteMassPort;
  readonly writes: (number | undefined)[];
} {
  const writes: (number | undefined)[] = [];
  return {
    writes,
    port: {
      athleteId: OWNER,
      store: {
        setAthleteMass: (id, mass): Promise<AthleteRecord | undefined> => {
          if (options.answer === 'throw') {
            return Promise.reject(new Error('site data is blocked'));
          }
          writes.push(mass);
          if (options.answer === 'none') {
            return Promise.resolve(undefined);
          }
          return Promise.resolve({
            id,
            displayName: 'You',
            createdAt: 0 as AthleteRecord['createdAt'],
            ...(mass === undefined ? {} : { mass }),
          });
        },
      },
    },
  };
}

function massBox(container: HTMLElement): HTMLInputElement {
  const found = container.querySelector<HTMLInputElement>('#oyl-rider-mass');
  if (found === null) {
    throw new Error('the weight box is not rendered');
  }
  return found;
}

function saveButton(container: HTMLElement): HTMLButtonElement {
  const found = queryAll<HTMLButtonElement>(container, 'button').find(
    (button) => button.textContent === 'Save weight',
  );
  if (found === undefined) {
    throw new Error('the save button is not rendered');
  }
  return found;
}

describe('SettingsView — your weight (#325)', () => {
  it('describes the box with how to clear it, under it and never tucked — #1023', async () => {
    const { port } = massPort();
    const mounted = await mount(
      <SettingsView
        selection="you"
        units="metric"
        onUnitsChange={() => undefined}
        mass={port}
        onRiderMassChange={() => undefined}
      />,
    );
    const ids = (massBox(mounted.container).getAttribute('aria-describedby') ?? '').split(' ');
    const hints = ids.map((id) => document.getElementById(id));
    expect(hints.map((hint) => hint?.textContent?.replace(/\s+/g, ' '))).toEqual([
      'Leave it blank to go back to the assumed 71.0 kg.',
    ]);
    // On the screen: no closed disclosure between the hint and the page.
    expect(hints[0]?.closest('details')).toBeNull();
    mounted.unmount();
  });

  // #1333: the weight is declared to a private room's instance, is in every
  // ride analysis' input and divides a synced summary's power per kilogram, so
  // the card says each — and the screen whose note is "each setting that sends
  // something says so beside it" nowhere says that nothing is sent.
  it('says where the weight is sent, and never that nothing is — #1333', async () => {
    const { port } = massPort();
    const mounted = await mount(
      <SettingsView
        selection="you"
        units="metric"
        onUnitsChange={() => undefined}
        mass={port}
        onRiderMassChange={() => undefined}
      />,
    );
    const said = (mounted.container.textContent ?? '').replace(/\s+/g, ' ');
    expect(said).toContain('Joining a private room sends it to that room’s instance');
    expect(said).toContain('asking for a ride analysis sends it to the model you chose');
    expect(said).toContain('A ride you sync with an instance carries your power per kilogram.');
    expect(said).not.toMatch(/nothing is sent anywhere/i);
    mounted.unmount();
  });

  it('writes what the rider typed, in kilograms, scoped to the athlete', async () => {
    const { port, writes } = massPort();
    const mounted = await mount(
      <SettingsView
        selection="you"
        units="metric"
        onUnitsChange={() => undefined}
        mass={port}
        onRiderMassChange={() => undefined}
      />,
    );

    await typeInto(massBox(mounted.container), '62.4');
    saveButton(mounted.container).click();
    await settle();

    expect(writes).toEqual([62.4]);
    mounted.unmount();
  });

  it('converts a weight typed in pounds before it is stored', async () => {
    // ⚠️ The assertion this panel exists to get right. A screen that wrote 154
    // would tell the physics a rider weighs 154 kg; one that multiplied would
    // write 339 and be refused, which would look like a validation problem
    // rather than a conversion one.
    const { port, writes } = massPort();
    const mounted = await mount(
      <SettingsView
        selection="you"
        units="imperial"
        onUnitsChange={() => undefined}
        mass={port}
        onRiderMassChange={() => undefined}
      />,
    );

    await typeInto(massBox(mounted.container), '154');
    saveButton(mounted.container).click();
    await settle();

    expect(writes).toHaveLength(1);
    expect(writes[0]).toBeCloseTo(69.853, 3);
    mounted.unmount();
  });

  it('shows a stored weight in the rider’s own units', async () => {
    // The other direction, and the one a units switch gets wrong: 69.853 kg is
    // 154.0 lb, and a box that showed 69.9 under a `lb` label would be telling
    // a rider they weigh five stone.
    const { port } = massPort();
    const mounted = await mount(
      <SettingsView
        selection="you"
        units="imperial"
        onUnitsChange={() => undefined}
        mass={port}
        riderMass={kilograms(154 * KILOGRAMS_PER_POUND)}
        onRiderMassChange={() => undefined}
      />,
    );

    expect(massBox(mounted.container).value).toBe('154.0');
    expect(mounted.container.textContent).toContain('lb');
    mounted.unmount();
  });

  it('re-seeds the box when the rider switches units', async () => {
    // ⚠️ A **re-render**, not a fresh mount: the panel has to notice, which is
    // what the `key` in `WeightPanel` is for. Without it the kilogram figure
    // sits under the new label and the next save stores a weight 2.2 times
    // light — a number the bounds accept and the physics rides.
    const { port } = massPort();
    const mounted = await mount(
      <SettingsView
        selection="you"
        units="metric"
        onUnitsChange={() => undefined}
        mass={port}
        riderMass={kilograms(70)}
        onRiderMassChange={() => undefined}
      />,
    );
    expect(massBox(mounted.container).value).toBe('70.0');

    await mounted.rerender(
      <SettingsView
        selection="you"
        units="imperial"
        onUnitsChange={() => undefined}
        mass={port}
        riderMass={kilograms(70)}
        onRiderMassChange={() => undefined}
      />,
    );

    expect(massBox(mounted.container).value).toBe('154.3');
    mounted.unmount();
  });

  it('does not let a confirmation outlive the units it was saved in', async () => {
    // ⚠️ The other half of the panel's `key`. The confirmation is held by
    // `WeightPanel` so that a save cannot destroy it (see `SettingsView.tsx`),
    // and the thing that must still retire it is a units switch: "the trainer
    // game now rides you at this weight" sitting above a box that has just been
    // re-seeded in pounds is a sentence about a number no longer on screen.
    const { port } = massPort();
    const mounted = await mount(
      <SettingsView
        selection="you"
        units="metric"
        onUnitsChange={() => undefined}
        mass={port}
        riderMass={kilograms(70)}
        onRiderMassChange={() => undefined}
      />,
    );

    await typeInto(massBox(mounted.container), '64');
    saveButton(mounted.container).click();
    await settle();
    expect(mounted.container.textContent).toContain(MASS_SAVED);

    await mounted.rerender(
      <SettingsView
        selection="you"
        units="imperial"
        onUnitsChange={() => undefined}
        mass={port}
        riderMass={kilograms(70)}
        onRiderMassChange={() => undefined}
      />,
    );

    expect(mounted.container.textContent).not.toContain(MASS_SAVED);
    mounted.unmount();
  });

  it('treats a blank box as a clear, and says the default is back', async () => {
    const { port, writes } = massPort();
    const mounted = await mount(
      <SettingsView
        selection="you"
        units="metric"
        onUnitsChange={() => undefined}
        mass={port}
        riderMass={kilograms(70)}
        onRiderMassChange={() => undefined}
      />,
    );

    await typeInto(massBox(mounted.container), '');
    saveButton(mounted.container).click();
    await settle();

    expect(writes).toEqual([undefined]);
    expect(mounted.container.textContent).toContain(MASS_CLEARED);
    mounted.unmount();
  });

  it('refuses a slipped decimal point without writing anything', async () => {
    const { port, writes } = massPort();
    const mounted = await mount(
      <SettingsView
        selection="you"
        units="metric"
        onUnitsChange={() => undefined}
        mass={port}
        onRiderMassChange={() => undefined}
      />,
    );

    await typeInto(massBox(mounted.container), '6.5');
    saveButton(mounted.container).click();
    await settle();

    expect(writes).toEqual([]);
    expect(mounted.container.textContent).toContain(MASS_REFUSAL);
    mounted.unmount();
  });

  it('tells the shell what came back off the row, not what it sent', async () => {
    // ⚠️ `saved.mass`, not `decision.mass`. A store that stored something else
    // must not be papered over by the value the screen handed it — that is the
    // "a write that reports success while the read cannot see it" shape, one
    // layer above the store.
    const told: (number | undefined)[] = [];
    const { port } = massPort();
    const mounted = await mount(
      <SettingsView
        selection="you"
        units="metric"
        onUnitsChange={() => undefined}
        mass={port}
        onRiderMassChange={(next) => {
          told.push(next);
        }}
      />,
    );

    await typeInto(massBox(mounted.container), '62.4');
    saveButton(mounted.container).click();
    await settle();

    expect(told).toEqual([62.4]);
    expect(mounted.container.textContent).toContain(MASS_SAVED);
    mounted.unmount();
  });

  it('does not tell the shell when the store wrote nothing, and says so', async () => {
    // `setAthleteMass` answers `undefined` for "there is no such athlete" and
    // does not throw, so a caller that only catches sees a resolved promise —
    // and a rider would be told the game was riding them at a weight that had
    // never been written down.
    const told: (number | undefined)[] = [];
    const { port } = massPort({ answer: 'none' });
    const mounted = await mount(
      <SettingsView
        selection="you"
        units="metric"
        onUnitsChange={() => undefined}
        mass={port}
        onRiderMassChange={(next) => {
          told.push(next);
        }}
      />,
    );

    await typeInto(massBox(mounted.container), '62.4');
    saveButton(mounted.container).click();
    await settle();

    expect(told).toEqual([]);
    const text = mounted.container.textContent ?? '';
    expect(text).toContain(MASS_NO_ATHLETE);
    expect(text).not.toContain(MASS_SAVED);
    mounted.unmount();
  });

  it('does not tell the shell when the write threw, and names the failure', async () => {
    const told: (number | undefined)[] = [];
    const { port } = massPort({ answer: 'throw' });
    const mounted = await mount(
      <SettingsView
        selection="you"
        units="metric"
        onUnitsChange={() => undefined}
        mass={port}
        onRiderMassChange={(next) => {
          told.push(next);
        }}
      />,
    );

    await typeInto(massBox(mounted.container), '62.4');
    saveButton(mounted.container).click();
    await settle();

    expect(told).toEqual([]);
    expect(mounted.container.textContent).toContain('site data is blocked');
    mounted.unmount();
  });

  it('says which weight is being ridden, and whether anybody chose it', async () => {
    // ⚠️ `assumed` carried up to the screen, `analysis/thresholds.ts`'s reason:
    // a guess in the same typeface as a measurement is one a rider learns to
    // trust.
    const { port } = massPort();
    const assumed = await mount(
      <SettingsView
        selection="you"
        units="metric"
        onUnitsChange={() => undefined}
        mass={port}
        onRiderMassChange={() => undefined}
      />,
    );
    expect(assumed.container.textContent).toContain('assumed');
    expect(assumed.container.textContent).toContain(String(DEFAULT_RIDER_MASS_KILOGRAMS));
    assumed.unmount();

    const entered = await mount(
      <SettingsView
        selection="you"
        units="metric"
        onUnitsChange={() => undefined}
        mass={port}
        riderMass={kilograms(62.4)}
        onRiderMassChange={() => undefined}
      />,
    );
    expect(entered.container.textContent).toContain('62.4');
    expect(entered.container.textContent).not.toContain('You have not entered one');
    entered.unmount();
  });

  it('offers no box at all where there is nothing to write to, and explains', async () => {
    const mounted = await mount(
      <SettingsView
        selection="you"
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
      />,
    );

    expect(mounted.container.querySelector('#oyl-rider-mass')).toBeNull();
    expect(mounted.container.textContent).toContain(MASS_NO_STORE);
    mounted.unmount();
  });
});

describe('announcements — #397', () => {
  function disk(): { readonly store: PreferenceStorage; readonly values: Map<string, string> } {
    const values = new Map<string, string>();
    return {
      values,
      store: {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => {
          values.set(key, value);
        },
      },
    };
  }

  it('is off until the rider turns it on, and keeps the choice on this device', async () => {
    const { store, values } = disk();
    const mounted = await mount(
      <SettingsView
        selection="look-and-sound"
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        announcements={store}
      />,
    );
    const toggle = mounted.container.querySelector<HTMLInputElement>(
      'section[aria-labelledby="oyl-announce-heading"] input',
    );
    expect(toggle?.checked).toBe(false);

    await act(async () => {
      toggle?.click();
      await Promise.resolve();
    });

    expect(readAnnouncementPreference(store).enabled).toBe(true);
    expect(values.size).toBe(1);
    expect(mounted.container.textContent).toContain(ANNOUNCEMENTS_SAVED);
    mounted.unmount();
  });

  it('says so when the device will not keep it', async () => {
    const refusing: PreferenceStorage = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    };
    const mounted = await mount(
      <SettingsView
        selection="look-and-sound"
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        announcements={refusing}
      />,
    );
    await act(async () => {
      mounted.container
        .querySelector<HTMLInputElement>('section[aria-labelledby="oyl-announce-heading"] input')
        ?.click();
      await Promise.resolve();
    });
    expect(mounted.container.textContent).toContain(ANNOUNCEMENTS_NOT_KEPT);
    mounted.unmount();
  });

  it('offers "never" on every row', async () => {
    const mounted = await mount(
      <SettingsView
        selection="look-and-sound"
        units="imperial"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        announcements={disk().store}
      />,
    );
    // #1031: chips — a fieldset of native radios each — where they were selects.
    // #3644: under the group's Advanced disclosure, no longer in the section.
    const groups = [
      ...mounted.container.querySelectorAll<HTMLFieldSetElement>(
        '[data-oyl-advanced="settings-look-and-sound"] fieldset',
      ),
    ];
    // Four since #399: power, distance to go, the next block, a climb ahead.
    expect(groups).toHaveLength(4);
    expect(
      mounted.container.querySelectorAll('[data-oyl-advanced="settings-look-and-sound"] select'),
    ).toHaveLength(0);
    for (const group of groups) {
      expect(group.classList.contains('oyl-chips')).toBe(true);
      const radios = [...group.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
      expect(radios.map((radio) => radio.value)).toContain('never');
      // One group, one name: the platform's one tab stop and arrow keys.
      expect(new Set(radios.map((radio) => radio.name)).size).toBe(1);
    }
    // The distance row is in the rider's own unit.
    expect(mounted.container.textContent).toContain('every 1 mi');
    // #399: the climb row is STORED in metres and LABELLED in the rider's
    // unit. #1440: in the unit's own steps, so the stored 250 m is shown as
    // the nearest imperial step, 1000 ft, rather than as 820 ft.
    const climb = mounted.container.querySelector<HTMLFieldSetElement>('#oyl-announce-climb');
    const chosen = climb?.querySelector<HTMLInputElement>('input:checked');
    expect(Number(chosen?.value)).toBeCloseTo(304.8, 6);
    expect(chosen?.closest('label')?.textContent).toContain('1000 ft before it starts');
    mounted.unmount();
  });

  it('writes the value a chip names, which is the one the select wrote — #1031', async () => {
    const { store } = disk();
    const mounted = await mount(
      <SettingsView
        selection="look-and-sound"
        units="imperial"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        announcements={store}
      />,
    );
    function chip(group: string, text: string): HTMLInputElement {
      const label = [
        ...mounted.container.querySelectorAll<HTMLLabelElement>(`#${group} label`),
      ].find((each) => each.textContent?.trim() === text);
      const input = label?.querySelector<HTMLInputElement>('input[type="radio"]');
      if (input === null || input === undefined) throw new Error(`no chip “${text}” in ${group}`);
      return input;
    }
    async function press(input: HTMLInputElement): Promise<void> {
      await act(async () => {
        input.click();
        await Promise.resolve();
      });
    }
    // Each group is named by its legend, the question the select's label asked.
    expect(mounted.container.querySelector('#oyl-announce-power > legend')?.textContent).toBe(
      'Say your power',
    );

    await press(chip('oyl-announce-power', 'every 2 min'));
    expect(readAnnouncementPreference(store).powerEverySeconds).toBe(120);
    expect(chip('oyl-announce-power', 'every 2 min').checked).toBe(true);

    await press(chip('oyl-announce-power', 'never'));
    expect(readAnnouncementPreference(store).powerEverySeconds).toBe('never');

    await press(chip('oyl-announce-distance', 'every 0.5 mi'));
    expect(readAnnouncementPreference(store).distanceEvery).toBe(0.5);

    await press(chip('oyl-announce-interval', '30 seconds before it starts'));
    expect(readAnnouncementPreference(store).intervalLeadSeconds).toBe(30);

    // Labelled in the rider's unit, stored in metres (#399), in imperial steps (#1440).
    await press(chip('oyl-announce-climb', '0.25 mi before it starts'));
    expect(readAnnouncementPreference(store).climbLeadMetres).toBeCloseTo(402.336, 6);
    expect(chip('oyl-announce-climb', '0.25 mi before it starts').checked).toBe(true);
    mounted.unmount();
  });

  it('gives every chip an id a selector can name, and its label points at it — #1031', async () => {
    const mounted = await mount(
      <SettingsView
        selection="look-and-sound"
        units="imperial"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        announcements={disk().store}
      />,
    );
    const radios = [
      ...mounted.container.querySelectorAll<HTMLInputElement>('.oyl-chips input[type="radio"]'),
    ];
    // The distance row's half-mile chip is the one whose value has a `.` in it.
    expect(radios.some((radio) => radio.value === '0.5')).toBe(true);
    for (const radio of radios) {
      expect(radio.id).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(mounted.container.querySelector(`#${radio.id}`)).toBe(radio);
      expect(radio.closest('label')?.htmlFor).toBe(radio.id);
    }
    mounted.unmount();
  });
});

describe('announcements under the Look and sound group’s Advanced disclosure — #3644', () => {
  function disk(): PreferenceStorage {
    const values = new Map<string, string>();
    return {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
    };
  }

  async function lookAndSound(
    store: PreferenceStorage,
  ): Promise<Awaited<ReturnType<typeof mount>>> {
    return mount(
      <SettingsView
        selection="look-and-sound"
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        announcements={store}
      />,
    );
  }

  function advanced(root: ParentNode): HTMLDetailsElement {
    const found = root.querySelector('details[data-oyl-advanced="settings-look-and-sound"]');
    if (!(found instanceof HTMLDetailsElement)) throw new Error('no Advanced disclosure');
    return found;
  }

  function summaryText(root: ParentNode): string {
    return (advanced(root).querySelector('summary')?.textContent ?? '').replace(/\s+/g, ' ').trim();
  }

  function chip(root: ParentNode, group: string, text: string): HTMLInputElement {
    const label = [...root.querySelectorAll<HTMLLabelElement>(`#${group} label`)].find(
      (each) => each.textContent?.trim() === text,
    );
    const input = label?.querySelector<HTMLInputElement>('input[type="radio"]');
    if (input === null || input === undefined) throw new Error(`no chip “${text}” in ${group}`);
    return input;
  }

  async function press(input: HTMLInputElement): Promise<void> {
    await act(async () => {
      input.click();
      await Promise.resolve();
    });
  }

  function theSwitch(root: ParentNode): HTMLInputElement {
    const found = root.querySelector<HTMLInputElement>(
      'section[aria-labelledby="oyl-announce-heading"] input[role="switch"]',
    );
    if (found === null) throw new Error('no announcements switch');
    return found;
  }

  it('keeps the switch and where it is kept in front, and the four rows in a named group under Advanced', async () => {
    const mounted = await lookAndSound(disk());
    const details = advanced(mounted.container);
    expect(details.open).toBe(false);
    // The disclosure is the last thing in the group.
    expect(details.nextElementSibling).toBeNull();
    expect(summaryText(mounted.container)).toBe(
      'Advanced: the steady power tone and how often each announcement is spoken',
    );

    const toggle = theSwitch(mounted.container);
    expect(toggle.closest('details')).toBeNull();
    // Where the choice is kept is the very next thing after the switch's paragraph.
    const next = toggle.closest('p')?.nextElementSibling;
    expect(next?.textContent).toBe(ANNOUNCEMENTS_STAY_HERE);
    expect(next?.closest('details')).toBeNull();

    const group = details.querySelector('.oyl-advanced__panel [role="group"]');
    expect(group?.getAttribute('aria-label')).toBe('How often each announcement is spoken');
    expect(
      [...(group?.querySelectorAll('fieldset > legend') ?? [])].map((each) => each.textContent),
    ).toEqual([
      'Say your power',
      'Say the distance to go',
      "Say a workout's next block",
      'Say a climb ahead',
    ]);
    expect(group?.querySelectorAll('input[type="radio"]')).toHaveLength(22);
    // None of the 22 is anywhere else.
    expect(
      [...mounted.container.querySelectorAll('.oyl-chips input[type="radio"]')].filter(
        (each) => each.closest('details') !== details,
      ),
    ).toHaveLength(0);
    mounted.unmount();
  });

  it('turning the switch on and off moves, opens and closes nothing', async () => {
    const mounted = await lookAndSound(disk());
    const order = (): string[] =>
      [...mounted.container.querySelectorAll('input, select, textarea, button, summary')].map(
        (each) =>
          `${each.tagName}#${each.id}${each.getAttribute('name') ?? ''}:${each.closest('details[open]') === null ? 'shut' : 'open'}`,
      );
    const before = order();
    await press(theSwitch(mounted.container));
    expect(theSwitch(mounted.container).checked).toBe(true);
    expect(advanced(mounted.container).open).toBe(false);
    expect(order()).toEqual(before);
    await press(theSwitch(mounted.container));
    expect(theSwitch(mounted.container).checked).toBe(false);
    expect(order()).toEqual(before);
    mounted.unmount();
  });

  it('says “1 changed” with power said every 30 seconds, and nothing with every row at its default', async () => {
    const store = disk();
    const mounted = await lookAndSound(store);
    expect(summaryText(mounted.container)).not.toMatch(/changed/);
    await press(chip(mounted.container, 'oyl-announce-power', 'every 30 seconds'));
    // Counted from the preference the rows draw, as the rider changes it.
    expect(summaryText(mounted.container)).toMatch(/ · 1 changed$/);
    // The switch is not under Advanced, and is not counted.
    await press(theSwitch(mounted.container));
    expect(summaryText(mounted.container)).toMatch(/ · 1 changed$/);
    await press(chip(mounted.container, 'oyl-announce-power', 'every 1 min'));
    expect(summaryText(mounted.container)).not.toMatch(/changed/);
    // One preference: a row changed after the switch keeps the switch on.
    expect(theSwitch(mounted.container).checked).toBe(true);
    expect(readAnnouncementPreference(store)).toEqual({ ...DEFAULT_ANNOUNCEMENTS, enabled: true });
    mounted.unmount();
  });

  it('keeps each of the four rows, changed inside the disclosure, and reads them back after a remount', async () => {
    const store = disk();
    const first = await lookAndSound(store);
    await press(chip(first.container, 'oyl-announce-power', 'every 2 min'));
    await press(chip(first.container, 'oyl-announce-distance', 'every 5 km'));
    await press(chip(first.container, 'oyl-announce-interval', '30 seconds before it starts'));
    await press(chip(first.container, 'oyl-announce-climb', '1000 m before it starts'));
    // The status message, outside the disclosure, said each was kept.
    const status = [...first.container.querySelectorAll('[role="status"]')].find((each) =>
      (each.textContent ?? '').includes(ANNOUNCEMENTS_SAVED),
    );
    expect(status?.closest('section[aria-labelledby="oyl-announce-heading"]')).not.toBeNull();
    expect(status?.closest('details')).toBeNull();
    first.unmount();

    // What a ride reads, over the same storage.
    expect(readAnnouncementPreference(store)).toEqual({
      ...DEFAULT_ANNOUNCEMENTS,
      powerEverySeconds: 120,
      distanceEvery: 5,
      intervalLeadSeconds: 30,
      climbLeadMetres: 1000,
    });
    // And Settings, mounted again, draws and counts it.
    const second = await lookAndSound(store);
    expect(chip(second.container, 'oyl-announce-power', 'every 2 min').checked).toBe(true);
    expect(chip(second.container, 'oyl-announce-distance', 'every 5 km').checked).toBe(true);
    expect(
      chip(second.container, 'oyl-announce-interval', '30 seconds before it starts').checked,
    ).toBe(true);
    expect(chip(second.container, 'oyl-announce-climb', '1000 m before it starts').checked).toBe(
      true,
    );
    expect(summaryText(second.container)).toMatch(/ · 4 changed$/);
    second.unmount();
  });

  it('is closed on a new device, and stays open after a reload once opened', async () => {
    const store = disk();
    const first = await lookAndSound(store);
    expect(advanced(first.container).open).toBe(false);
    await act(async () => {
      advanced(first.container).open = true;
      advanced(first.container).dispatchEvent(new Event('toggle'));
      await Promise.resolve();
    });
    first.unmount();
    const second = await lookAndSound(store);
    expect(advanced(second.container).open).toBe(true);
    second.unmount();
  });
});

describe('sounds — #400', () => {
  it('is off until the rider turns it on, and keeps the choice and the volume on this device', async () => {
    const values = new Map<string, string>();
    const store: PreferenceStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
    };
    const mounted = await mount(
      <SettingsView
        selection="look-and-sound"
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        announcements={store}
      />,
    );
    const toggle = mounted.container.querySelector<HTMLInputElement>(
      '.oyl-sounds input[type="checkbox"]',
    );
    expect(toggle?.checked).toBe(false);
    // #400's review: the distance note is played only on the frame its sentence
    // is said (a sound is never the only carrier), so the copy must not promise
    // it to a rider who has Sounds on and announcements off.
    // #666: the explanation is in the panel's ⓘ (#1031; "More about sounds" until then).
    const copy = mounted.container.querySelector('.oyl-sounds')?.textContent ?? '';
    expect(copy.replace(/\s+/g, ' ')).toContain(
      'That note plays only with its spoken sentence, so it needs announcements turned on above, with ' +
        '“Say the distance to go” set to a distance.',
    );
    await act(async () => {
      toggle?.click();
      await Promise.resolve();
    });
    expect(readCuePreference(store)).toEqual({ ...DEFAULT_CUES, enabled: true });
    // The mute is NOT here: it is on the ride's own screen, where the sound is.
    expect(
      [...mounted.container.querySelectorAll('button')].some(
        (each) => each.textContent === 'Mute sounds',
      ),
    ).toBe(false);
    mounted.unmount();
  });
});

describe('the workout sounds’ own switches — #3663', () => {
  it('keeps each switch on this device: a fresh view over the same storage shows the new state', async () => {
    const values = new Map<string, string>();
    const store: PreferenceStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
    };
    const view = () =>
      mount(
        <SettingsView
          selection="look-and-sound"
          units="metric"
          onUnitsChange={() => undefined}
          onRiderMassChange={() => undefined}
          announcements={store}
        />,
      );
    const named = (root: HTMLElement, name: string) =>
      [...root.querySelectorAll<HTMLInputElement>('.oyl-sounds input[role="switch"]')].find(
        (each) => (each.closest('label')?.textContent ?? '').trim() === name,
      );

    const first = await view();
    expect(named(first.container, BLOCK_NOTES_LABEL)?.checked).toBe(true);
    expect(named(first.container, TONE_LABEL)?.checked).toBe(false);
    await act(async () => {
      named(first.container, BLOCK_NOTES_LABEL)?.click();
      await Promise.resolve();
    });
    await act(async () => {
      named(first.container, TONE_LABEL)?.click();
      await Promise.resolve();
    });
    expect(first.container.textContent).toContain(ANNOUNCEMENTS_SAVED);
    first.unmount();

    const second = await view();
    expect(named(second.container, BLOCK_NOTES_LABEL)?.checked).toBe(false);
    expect(named(second.container, TONE_LABEL)?.checked).toBe(true);
    // The master was not touched by either.
    expect(readCuePreference(store)).toEqual({
      ...DEFAULT_CUES,
      tone: true,
      blockNotes: false,
    });
    second.unmount();
  });

  it('switches only the countdown notes, and a fresh view over the same storage keeps it — #3664', async () => {
    const values = new Map<string, string>();
    const store: PreferenceStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
    };
    const view = () =>
      mount(
        <SettingsView
          selection="look-and-sound"
          units="metric"
          onUnitsChange={() => undefined}
          onRiderMassChange={() => undefined}
          announcements={store}
        />,
      );
    const named = (root: HTMLElement, name: string) =>
      [...root.querySelectorAll<HTMLInputElement>('.oyl-sounds input[role="switch"]')].find(
        (each) => (each.closest('label')?.textContent ?? '').trim() === name,
      );
    const first = await view();
    expect(named(first.container, COUNTDOWN_LABEL)?.checked).toBe(true);
    await act(async () => {
      named(first.container, COUNTDOWN_LABEL)?.click();
      await Promise.resolve();
    });
    first.unmount();
    const second = await view();
    expect(named(second.container, COUNTDOWN_LABEL)?.checked).toBe(false);
    expect(named(second.container, BLOCK_NOTES_LABEL)?.checked).toBe(true);
    expect(readCuePreference(store)).toEqual({ ...DEFAULT_CUES, countdown: false });
    second.unmount();
  });

  it('puts the tone’s switch first under Advanced and the block notes’ in front, and counts the tone when on', async () => {
    const values = new Map<string, string>();
    const store: PreferenceStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
    };
    const mounted = await mount(
      <SettingsView
        selection="look-and-sound"
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        announcements={store}
      />,
    );
    const details = mounted.container.querySelector<HTMLDetailsElement>(
      'details[data-oyl-advanced="settings-look-and-sound"]',
    );
    const summary = () =>
      (details?.querySelector('summary')?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const named = (name: string) =>
      [...mounted.container.querySelectorAll<HTMLInputElement>('input[role="switch"]')].find(
        (each) => (each.closest('label')?.textContent ?? '').trim() === name,
      );
    const tone = named(TONE_LABEL);
    expect(details?.open).toBe(false);
    // The tone's switch is the first control in the disclosure; the notes' is not in it.
    expect(tone?.closest('details')).toBe(details);
    expect(details?.querySelector('.oyl-advanced__panel input')).toBe(tone);
    expect(named(BLOCK_NOTES_LABEL)?.closest('details')).toBeNull();
    expect(summary()).not.toMatch(/changed/);

    await act(async () => {
      tone?.click();
      await Promise.resolve();
    });
    expect(summary()).toMatch(/ · 1 changed$/);
    // Read back as a ride reads it, and said outside the closed disclosure.
    expect(readCuePreference(store).tone).toBe(true);
    const said = mounted.container.querySelector('section.oyl-sounds [role="status"]');
    expect(said?.textContent).toContain(ANNOUNCEMENTS_SAVED);
    expect(said?.closest('details')).toBeNull();
    mounted.unmount();
  });

  it('says where each switch really is: the notes’ below the master, the tone’s under Advanced — #3765', async () => {
    const values = new Map<string, string>();
    const store: PreferenceStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
    };
    const mounted = await mount(
      <SettingsView
        selection="look-and-sound"
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        announcements={store}
      />,
    );
    // Unmounted however it ends, so a red here leaves nothing for the next test.
    try {
      const section = mounted.container.querySelector('section.oyl-sounds');
      const help = (section?.querySelector('.oyl-section-help__panel')?.textContent ?? '').replace(
        /\s+/g,
        ' ',
      );
      // Neither switch is "under Play sounds during a ride" any more (#3663).
      expect(help).not.toContain('under Play sounds during a ride');
      expect(help).toContain(TONE_HELP);
      expect(TONE_HELP).toContain('under Advanced, at the end of Look and sound');
      expect(help).toContain('turn them off with their switch below.');
      // And the help is true of the page: the tone's switch is in the group's
      // Advanced disclosure; the notes' is in this section, after the master.
      const named = (name: string) =>
        [...mounted.container.querySelectorAll<HTMLInputElement>('input[role="switch"]')].find(
          (each) => (each.closest('label')?.textContent ?? '').trim() === name,
        );
      const advanced = named(TONE_LABEL)?.closest('details');
      expect(advanced?.getAttribute('data-oyl-advanced')).toBe('settings-look-and-sound');
      expect(advanced?.querySelector('summary')?.textContent).toMatch(/^Advanced/);
      const master = named('Play sounds during a ride');
      const notes = named(BLOCK_NOTES_LABEL);
      expect(notes?.closest('section')).toBe(section);
      expect(
        master !== undefined &&
          notes !== undefined &&
          (master.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
      ).toBe(true);
      // The one sentence under the notes' switch names both sounds it is read
      // with, so it reads right under one visible switch and with the tone's.
      const note = mounted.container.querySelector('#oyl-sounds-need-master');
      expect(note?.textContent).toBe(SOUND_SWITCHES_NEED_MASTER);
      expect(note?.textContent).not.toMatch(/^These/);
      expect(note?.textContent).toContain('block-change notes');
      expect(note?.textContent).toContain('steady power tone');
    } finally {
      mounted.unmount();
    }
  });
});

describe('the game world — #475', () => {
  function disk(): PreferenceStorage {
    const values = new Map<string, string>();
    return {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
    };
  }

  async function settings(
    store: PreferenceStorage,
    group: SettingsGroupId = 'games-and-world',
  ): Promise<Awaited<ReturnType<typeof mount>>> {
    return mount(
      <SettingsView
        selection={group}
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        announcements={store}
      />,
    );
  }

  it('draws every on/off setting on the screen as a switch, still a checkbox (#994)', async () => {
    // #3642: the four are in two groups now, each opened in turn.
    for (const [group, panels] of [
      ['look-and-sound', ['.oyl-announce', '.oyl-sounds', '.oyl-menu-sounds']],
      ['games-and-world', ['.oyl-world']],
    ] as const) {
      const mounted = await settings(disk(), group);
      for (const panel of panels) {
        const box = mounted.container.querySelector<HTMLInputElement>(
          `${panel} input[role="switch"]`,
        );
        expect(box?.type, panel).toBe('checkbox');
      }
      mounted.unmount();
    }
  });

  it('is the realistic world until the rider chooses otherwise, and keeps the choice on this device — #3523', async () => {
    const store = disk();
    const mounted = await settings(store);
    const toggle = mounted.container.querySelector<HTMLInputElement>(
      '.oyl-world input[type="checkbox"]',
    );
    expect(toggle?.checked).toBe(true);
    await act(async () => {
      toggle?.click();
      await Promise.resolve();
    });
    // The standard world, kept as a choice of its own rather than as "never chosen".
    expect(store.getItem('oyl.game.realisticWorld.v1')).toBe('off');
    expect(readRealisticWorldChoice(store)).toBe(false);
    expect(mounted.container.textContent).toContain(ANNOUNCEMENTS_SAVED);
    // …and back on again, which is a choice kept too, not a deletion.
    await act(async () => {
      toggle?.click();
      await Promise.resolve();
    });
    expect(readRealisticWorldChoice(store)).toBe(true);
    mounted.unmount();

    // A fresh screen reads what was kept.
    const off = disk();
    off.setItem('oyl.game.realisticWorld.v1', 'off');
    const again = await settings(off);
    expect(
      again.container.querySelector<HTMLInputElement>('.oyl-world input[type="checkbox"]')?.checked,
    ).toBe(false);
    again.unmount();
  });

  it('says the realistic world is the default, and that turning it off is the standard one — #3523', async () => {
    const mounted = await settings(disk());
    const copy = (mounted.container.querySelector('.oyl-world')?.textContent ?? '').replace(
      /\s+/g,
      ' ',
    );
    expect(copy).toContain('The trainer game draws the realistic world');
    expect(copy).toContain('unless you turn it off here for the standard one');
    mounted.unmount();
  });

  it('says what happens offline before the rider chooses it — ADR 0026 D-7', async () => {
    const mounted = await settings(disk());
    const copy = (mounted.container.querySelector('.oyl-world')?.textContent ?? '').replace(
      /\s+/g,
      ' ',
    );
    expect(copy).toContain(
      'In a browser the realistic world is downloaded when a ride starts — about 33 MB. ' +
        'About 6 MB of that is downloaded earlier if you look at your rider in Settings. ' +
        'It is not kept on this device for use offline. With no network, or',
    );
    expect(copy).toContain('the ride is in the standard world instead and the ride screen says so');
    mounted.unmount();
  });

  it('says so when the device will not keep it', async () => {
    const refusing: PreferenceStorage = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    };
    const mounted = await settings(refusing);
    await act(async () => {
      mounted.container
        .querySelector<HTMLInputElement>('.oyl-world input[type="checkbox"]')
        ?.click();
      await Promise.resolve();
    });
    expect(mounted.container.textContent).toContain(ANNOUNCEMENTS_NOT_KEPT);
    mounted.unmount();
  });

  it('says why the last realistic ride left the realistic world, from what that ride kept — #2289', async () => {
    const store = disk();
    // Nothing kept: nothing said.
    const before = await settings(store);
    const nothing = before.container.querySelector('.oyl-world__report');
    before.unmount();
    expect(nothing).toBeNull();
    writeRealisticReport(store, {
      frameMsLimit: 45,
      settling: { frames: 30, slow: 3, worstMs: 280 },
      steps: [
        {
          rung: 1,
          left: true,
          rideSeconds: 92,
          frames: 30,
          overFrameMs: 30,
          medianMs: 58,
          worstMs: 71,
        },
      ],
    });
    const mounted = await settings(store);
    const box = mounted.container.querySelector('.oyl-world .oyl-world__report');
    const text = (node: Element | null | undefined): string =>
      (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
    // One plain line, outside the disclosure…
    const main = box?.querySelector(':scope > p');
    // …and the figures behind a native, closed "Details" whose summary is plain text.
    const details = box?.querySelector(':scope > details');
    const summary = details?.querySelector(':scope > summary');
    const summaryChildren = summary?.children.length;
    const open = details?.hasAttribute('open');
    const figures = text(details);
    mounted.unmount();
    expect(text(main)).toBe(
      'Your last ride in the realistic world switched to the standard world after 1 min 32 s because its frames were too slow.',
    );
    expect(text(main)).not.toMatch(/\bms\b|\d+\s+frames?\b|median|longest/);
    expect(text(summary)).toBe('Details');
    expect(summaryChildren).toBe(0);
    expect(open).toBe(false);
    expect(figures).toContain(
      'While the world loaded, its first 30 frames were not counted: 3 took longer than 45 ms, the longest 280 ms.',
    );
    expect(figures).toContain(
      'After 1 min 32 s it switched to the standard world: 30 of the last 30 frames took longer than 45 ms (median 58 ms, longest 71 ms).',
    );
  });

  it('says plainly when the last realistic ride stayed, with no empty disclosure', async () => {
    const store = disk();
    writeRealisticReport(store, { frameMsLimit: 45, steps: [] });
    const mounted = await settings(store);
    const box = mounted.container.querySelector('.oyl-world .oyl-world__report');
    const copy = (box?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const details = box?.querySelector('details');
    mounted.unmount();
    expect(copy).toBe('Your last ride in the realistic world stayed in it.');
    expect(details).toBeNull();
  });
});

describe('drafting on your own — #2425, ADR 0066 D-6', () => {
  function disk(): PreferenceStorage {
    const values = new Map<string, string>();
    return {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
    };
  }

  const settings = (store: PreferenceStorage) =>
    mount(
      <SettingsView
        selection="games-and-world"
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        announcements={store}
      />,
    );

  const toggleIn = (root: ParentNode) =>
    root.querySelector<HTMLInputElement>('.oyl-solo-draft input[role="switch"]');

  it('is on until the rider turns it off, kept on this device and read back by the ride’s own reader', async () => {
    const store = disk();
    const mounted = await settings(store);
    const toggle = toggleIn(mounted.container);
    expect(toggle?.closest('label')?.textContent).toContain('Draft behind the pacer and your best');
    expect(toggle?.checked).toBe(true);
    expect(readSoloDraftChoice(store)).toBe(true);
    await act(async () => {
      toggle?.click();
      await Promise.resolve();
    });
    expect(readSoloDraftChoice(store)).toBe(false);
    expect(readDraftReadingChoice(store)).toBe(true);
    expect(mounted.container.querySelector('.oyl-solo-draft')?.textContent).toContain(
      ANNOUNCEMENTS_SAVED,
    );
    mounted.unmount();

    const again = await settings(store);
    expect(toggleIn(again.container)?.checked).toBe(false);
    again.unmount();
  });

  it('says it changes nothing in a room, that it reaches a lap race (#2461), and never in watts', async () => {
    const mounted = await settings(disk());
    // #3645: its help is the second part of the one Draft section's ⓘ.
    const copy = (
      mounted.container.querySelector('section[aria-labelledby="oyl-draft-reading-heading"]')
        ?.textContent ?? ''
    ).replace(/\s+/g, ' ');
    expect(copy).toContain('It changes nothing in a room.');
    // ADR 0067 D-3.4: the switch reaches the lap race, for every racer.
    expect(copy).toContain('turning this off turns the draft off for every racer');
    expect(copy).not.toContain('in a room or a race');
    expect(copy).not.toMatch(/\bW\b|watt/i);
    mounted.unmount();
  });
});

describe('the You and Games and world groups tidied — #3645', () => {
  function disk(): { readonly store: PreferenceStorage; readonly values: Map<string, string> } {
    const values = new Map<string, string>();
    return {
      values,
      store: {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => {
          values.set(key, value);
        },
      },
    };
  }

  const games = (store: PreferenceStorage) =>
    mount(
      <SettingsView
        selection="games-and-world"
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        announcements={store}
      />,
    );

  it('ends You with where thresholds are set, one sentence and a link to Analysis', async () => {
    const mounted = await mount(
      <SettingsView
        selection="you"
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
      />,
    );
    const headings = [...mounted.container.querySelectorAll('h3')];
    const last = headings.at(-1);
    expect(last?.textContent).toBe('Your thresholds');
    const section = last?.closest('section');
    expect(section?.getAttribute('aria-labelledby')).toBe(last?.id);
    expect(section?.nextElementSibling ?? null).toBeNull();
    expect(section?.querySelector('p.oyl-muted')?.textContent).toBe(THRESHOLDS_ARE_ON_ANALYSIS);
    const links = [...(section?.querySelectorAll('a') ?? [])];
    // #3688 adds a second, to Find your threshold (`find-threshold-links.test.tsx`).
    expect(links.map((each) => each.textContent)).toEqual([
      THRESHOLDS_LINK_TEXT,
      'Find your threshold',
    ]);
    expect(links[0]?.getAttribute('href')).toBe(hrefFor(routeById('analysis')));
    // Links and nothing else: no control, no button.
    expect(section?.querySelectorAll('input, select, textarea, button')).toHaveLength(0);
    mounted.unmount();
  });

  it('draws one Draft section with both switches, each kept under its own key and read back after a remount', async () => {
    const { store, values } = disk();
    const first = await games(store);
    const section = first.container.querySelector(
      'section[aria-labelledby="oyl-draft-reading-heading"]',
    );
    expect(section?.querySelector('h3')?.textContent).toBe('Draft');
    const switches = (root: ParentNode) => [
      ...(root
        .querySelector('section[aria-labelledby="oyl-draft-reading-heading"]')
        ?.querySelectorAll<HTMLInputElement>('input[role="switch"]') ?? []),
    ];
    expect(
      switches(first.container).map((each) => each.closest('label')?.textContent?.trim()),
    ).toEqual(['Show my draft', 'Draft behind the pacer and your best']);
    // Four h3 sections, in order.
    expect([...first.container.querySelectorAll('h3')].map((each) => each.textContent)).toEqual([
      'Game world',
      'Draft',
      'Help in Delivery',
      'Help in a lap race',
    ]);

    // The first switch off: its key alone is written.
    await act(async () => {
      switches(first.container)[0]?.click();
      await Promise.resolve();
    });
    expect(readDraftReadingChoice(store)).toBe(false);
    expect(readSoloDraftChoice(store)).toBe(true);
    const soloKeyBefore = [...values.keys()].filter((key) => key !== DRAFT_READING_STORAGE_KEY);
    expect(soloKeyBefore).toEqual([]);
    first.unmount();

    const second = await games(store);
    expect(switches(second.container).map((each) => each.checked)).toEqual([false, true]);
    // The second switch off: the first one's stored value is untouched.
    const readingStored = values.get(DRAFT_READING_STORAGE_KEY);
    await act(async () => {
      switches(second.container)[1]?.click();
      await Promise.resolve();
    });
    expect(readSoloDraftChoice(store)).toBe(false);
    expect(values.get(DRAFT_READING_STORAGE_KEY)).toBe(readingStored);
    expect(readDraftReadingChoice(store)).toBe(false);
    expect(values.size).toBe(2);
    second.unmount();

    const third = await games(store);
    expect(switches(third.container).map((each) => each.checked)).toEqual([false, false]);
    third.unmount();
  });

  it('keeps all six draft help paragraphs behind the one ⓘ, in their old order, the second part led in', async () => {
    const mounted = await games(disk().store);
    const section = mounted.container.querySelector(
      'section[aria-labelledby="oyl-draft-reading-heading"]',
    );
    const helps = section?.querySelectorAll('.oyl-section-help') ?? [];
    expect(helps).toHaveLength(1);
    const paragraphs = [...(helps[0]?.querySelectorAll('.oyl-section-help__panel > p') ?? [])].map(
      (each) => (each.textContent ?? '').replace(/\s+/g, ' ').trim(),
    );
    expect(paragraphs).toHaveLength(7);
    expect(paragraphs[0]).toMatch(/^Riding close behind another rider in a room/);
    expect(paragraphs[1]).toMatch(/^If spoken announcements are on/);
    expect(paragraphs[2]).toMatch(/^On a ride on your own, this also shows the draft/);
    expect(paragraphs[3]).toBe(SOLO_DRAFT_LEAD_IN);
    expect(paragraphs[4]).toMatch(/^On a ride on your own, riding close behind the pacer/);
    expect(paragraphs[5]).toMatch(/^In a lap race against bots/);
    expect(paragraphs[6]).toMatch(/^Turn this off to ride on your own with no draft at all/);
    mounted.unmount();
  });
});

describe('the draft indicator — #787, ADR 0038 D-5', () => {
  function disk(): PreferenceStorage {
    const values = new Map<string, string>();
    return {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
    };
  }

  async function settings(store: PreferenceStorage) {
    return mount(
      <SettingsView
        selection="games-and-world"
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        announcements={store}
      />,
    );
  }

  const toggleIn = (root: ParentNode) =>
    root.querySelector<HTMLInputElement>('.oyl-draft-reading input[role="switch"]');

  it('is on until the rider turns it off, and keeps the choice on this device, read back by the ride’s own reader', async () => {
    const store = disk();
    const mounted = await settings(store);
    const toggle = toggleIn(mounted.container);
    expect(toggle?.type).toBe('checkbox');
    expect(toggle?.checked).toBe(true);
    expect(readDraftReadingChoice(store)).toBe(true);
    await act(async () => {
      toggle?.click();
      await Promise.resolve();
    });
    expect(readDraftReadingChoice(store)).toBe(false);
    expect(mounted.container.textContent).toContain(ANNOUNCEMENTS_SAVED);
    await act(async () => {
      toggle?.click();
      await Promise.resolve();
    });
    expect(readDraftReadingChoice(store)).toBe(true);
    mounted.unmount();

    const off = disk();
    off.setItem(DRAFT_READING_STORAGE_KEY, 'off');
    const again = await settings(off);
    expect(toggleIn(again.container)?.checked).toBe(false);
    again.unmount();
  });

  it('says it changes what the rider sees and hears, not whether a room drafts, and never in watts', async () => {
    const mounted = await settings(disk());
    const copy = (mounted.container.querySelector('.oyl-draft-reading')?.textContent ?? '').replace(
      /\s+/g,
      ' ',
    );
    expect(copy).toContain('whether a room drafts is chosen by whoever made it');
    expect(copy).not.toMatch(/\bW\b|watt/i);
    mounted.unmount();
  });

  it('says so when the device will not keep it', async () => {
    const refusing: PreferenceStorage = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    };
    const mounted = await settings(refusing);
    await act(async () => {
      toggleIn(mounted.container)?.click();
      await Promise.resolve();
    });
    expect(mounted.container.textContent).toContain(ANNOUNCEMENTS_NOT_KEPT);
    mounted.unmount();
  });
});

describe('the ride map’s tiles — the owner’s decision of 2026-09-25', () => {
  function disk(): PreferenceStorage {
    const values = new Map<string, string>();
    return {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
    };
  }

  const PUBLISHED = readBasemapConfig({});

  // An explicit parameter rather than a default: a default would turn the
  // no-map case's `undefined` back into the published archive.
  async function settings(store: PreferenceStorage, basemap: BasemapConfig | undefined) {
    return mount(
      <SettingsView
        selection="maps"
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        announcements={store}
        basemap={basemap}
      />,
    );
  }

  function toggleIn(mounted: { container: HTMLElement }): HTMLInputElement | null {
    return mounted.container.querySelector<HTMLInputElement>(
      '.oyl-map-tiles input[type="checkbox"]',
    );
  }

  it('is on until the rider turns it off, and keeps the choice on this device', async () => {
    const store = disk();
    const mounted = await settings(store, PUBLISHED);
    const toggle = toggleIn(mounted);
    expect(toggle?.checked).toBe(true);
    await act(async () => {
      toggle?.click();
      await Promise.resolve();
    });
    expect(readMapTilesChoice(store)).toBe(false);
    expect(mounted.container.textContent).toContain(ANNOUNCEMENTS_SAVED);
    await act(async () => {
      toggle?.click();
      await Promise.resolve();
    });
    expect(readMapTilesChoice(store)).toBe(true);
    mounted.unmount();

    // A fresh screen reads what was kept.
    const off = disk();
    off.setItem(MAP_TILES_STORAGE_KEY, 'off');
    const again = await settings(off, PUBLISHED);
    expect(toggleIn(again)?.checked).toBe(false);
    again.unmount();
  });

  it('says what turning it on sends, and to the host the build actually uses', async () => {
    const mounted = await settings(disk(), PUBLISHED);
    const copy = (mounted.container.querySelector('.oyl-map-tiles')?.textContent ?? '').replace(
      /\s+/g,
      ' ',
    );
    expect(copy).toContain('asks tiles.openzigs.com for the map around where you rode');
    expect(copy).toContain('sends the map area and your device’s IP address to tiles.openzigs.com');
    expect(copy).toContain('It sends no ride data');
    // #558: about the host this project runs, the screen says what Cloudflare
    // keeps and for how long — the retired "no record" promise was false.
    expect(copy).toContain(
      'Cloudflare, which runs tiles.openzigs.com for us, keeps a record of each map request — your IP address, the time, and your device or browser type, not which part of the map — that our Cloudflare account can see for up to 7 days.',
    );
    expect(copy).toContain('We don’t use it or share it.');
    expect(copy).not.toContain('no record');
    // #559's review: the tile is chosen by a Range header the kept record does
    // not include, so the screen must not say the record names the tiles.
    expect(copy).not.toContain('which map tiles were asked for');
    mounted.unmount();

    // A self-hoster's build names its own host, not ours.
    const theirs = await settings(disk(), {
      archiveUrl: 'https://maps.example.net/a.pmtiles',
      attribution: OSM_ATTRIBUTION,
    });
    const theirCopy = theirs.container.querySelector('.oyl-map-tiles')?.textContent ?? '';
    expect(theirCopy).toContain('maps.example.net');
    expect(theirCopy).not.toContain('tiles.openzigs.com');
    // …and no retention claim is made either way about somebody else's server,
    // whose logs this app knows nothing about (#535 review, #558).
    expect(theirCopy).not.toContain('no record');
    expect(theirCopy).not.toContain('Cloudflare');
    expect(theirCopy).not.toContain('7 days');
    expect(theirCopy).not.toContain('keeps');
    theirs.unmount();
  });

  it('says the switch governs a drawn route’s heights too, and names the terrain archive’s host — #2013', async () => {
    const withTerrain = await mount(
      <SettingsView
        selection="maps"
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        announcements={disk()}
        basemap={PUBLISHED}
        terrain={{ archiveUrl: 'https://heights.example.net/terrain.pmtiles' }}
      />,
    );
    const copy = (withTerrain.container.querySelector('.oyl-map-tiles')?.textContent ?? '').replace(
      /\s+/g,
      ' ',
    );
    expect(copy).toContain(
      'Drawing or redrawing a route also asks heights.example.net for the heights of the ground along it, in squares several kilometres across.',
    );
    withTerrain.unmount();

    // A build that reads no heights does not say it does.
    const without = await settings(disk(), PUBLISHED);
    expect(without.container.querySelector('.oyl-map-tiles')?.textContent).not.toContain(
      'heights of the ground',
    );
    without.unmount();
  });

  /**
   * #4843: a routing graph file's name says which square it is, so the record
   * says more about a drawn route than "not which part of the map". The words
   * are the owner's (2026-12-24), typed here rather than imported.
   */
  const SQUARES =
    'One exception: when you draw a route that follows roads and no instance of yours works it out, the record also shows which large squares of the map the route crosses, each about 28 by 22 km in the United States.';

  async function ridePanel(
    basemap: BasemapConfig | undefined,
    routingGraph: RoutingGraphConfig | undefined,
  ): Promise<string> {
    const mounted = await mount(
      <SettingsView
        selection="maps"
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        announcements={disk()}
        basemap={basemap}
        routingGraph={routingGraph}
      />,
    );
    const copy = mounted.container.querySelector('.oyl-map-tiles')?.textContent ?? '';
    mounted.unmount();
    return copy.replace(/\s+/g, ' ');
  }

  it('says, straight after what Cloudflare keeps, that a drawn route’s squares are in it — #4843', async () => {
    const graph = readRoutingGraphConfig({});
    expect(graph).toBeDefined();
    expect(await ridePanel(PUBLISHED, graph)).toContain(
      `that our Cloudflare account can see for up to 7 days. ${SQUARES} We don’t use it or share it.`,
    );
  });

  it('says nothing of the squares in a build whose record cannot hold them — #4843', async () => {
    const theirs: BasemapConfig = {
      archiveUrl: 'https://maps.example.net/a.pmtiles',
      attribution: OSM_ATTRIBUTION,
    };
    const ours = readRoutingGraphConfig({});
    const elsewhere: RoutingGraphConfig = {
      manifestUrl: 'https://maps.example.net/routing/r/manifest.json',
    };
    const builds: readonly [
      string,
      BasemapConfig | undefined,
      RoutingGraphConfig | undefined,
      boolean,
    ][] = [
      ['our tile host, no routing map', PUBLISHED, undefined, true],
      ['our tile host, a routing map on another', PUBLISHED, elsewhere, true],
      ['another tile host with a routing map of its own', theirs, elsewhere, false],
      ['another tile host, our routing map', theirs, ours, false],
      ['no map', undefined, undefined, false],
    ];
    for (const [build, basemap, graph, recordNamed] of builds) {
      const copy = await ridePanel(basemap, graph);
      expect(copy, build).toContain('Ride map');
      expect(copy.includes('keeps a record of each map request'), build).toBe(recordNamed);
      expect(copy, build).not.toContain('One exception');
      expect(copy, build).not.toContain('28 by 22 km');
    }
  });

  it('offers no switch in a build with no map, and says it asks for nothing', async () => {
    const mounted = await settings(disk(), undefined);
    expect(toggleIn(mounted)).toBeNull();
    expect(mounted.container.querySelector('.oyl-map-tiles')?.textContent).toContain(
      'never asks a tile server for anything',
    );
    mounted.unmount();
  });

  it('says so when the device will not keep it', async () => {
    const refusing: PreferenceStorage = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    };
    const mounted = await settings(refusing, PUBLISHED);
    await act(async () => {
      toggleIn(mounted)?.click();
      await Promise.resolve();
    });
    expect(mounted.container.textContent).toContain(ANNOUNCEMENTS_NOT_KEPT);
    mounted.unmount();
  });

  /**
   * #3646: the one paragraph as it was on `main` before the list, word for
   * word from its JSX, for a host, a terrain host or none, and the retention
   * sentences only for our host. The list must say exactly this, sentence
   * for sentence and in this order.
   */
  function paragraphBefore3646(host: string, terrain: string | undefined, ours: boolean): string {
    return (
      `When this is on, opening a ride that has GPS asks ${host} for the map around where you rode. ` +
      `That sends the map area and your device’s IP address to ${host}. It sends no ride data. ` +
      `With the realistic world chosen, choosing or saving a route also asks ${host}, once for that route, for the map along it, so the game can place towns where the map has them — but never for the map near your privacy zones.` +
      (terrain === undefined
        ? ''
        : ` Drawing or redrawing a route also asks ${terrain} for the heights of the ground along it, in squares several kilometres across.`) +
      (ours
        ? ` Cloudflare, which runs ${host} for us, keeps a record of each map request — your IP address, the time, and your device or browser type, not which part of the map — that our Cloudflare account can see for up to 7 days. We don’t use it or share it.`
        : '') +
      ` When it is off, the app asks ${host} for nothing and draws your route on a plain background.`
    );
  }

  const sentences = (text: string): string[] =>
    text
      .replace(/\s+/g, ' ')
      .trim()
      .split(/(?<=\.) (?=[A-Z])/);

  for (const ours of [true, false]) {
    for (const terrain of [undefined, 'heights.example.net']) {
      it(`lays the same sentences out as a lead, a list and a closing line — ${ours ? 'our host' : 'another host'}, ${terrain === undefined ? 'no terrain' : 'terrain'} (#3646)`, async () => {
        const basemap: BasemapConfig | undefined = ours
          ? PUBLISHED
          : { archiveUrl: 'https://maps.example.net/a.pmtiles', attribution: OSM_ATTRIBUTION };
        if (basemap === undefined) throw new Error('this build publishes no basemap');
        const host = new URL(basemap.archiveUrl).host;
        const mounted = await mount(
          <SettingsView
            selection="maps"
            units="metric"
            onUnitsChange={() => undefined}
            onRiderMassChange={() => undefined}
            announcements={disk()}
            basemap={basemap}
            {...(terrain === undefined
              ? {}
              : { terrain: { archiveUrl: `https://${terrain}/terrain.pmtiles` } })}
          />,
        );
        const kept = mounted.container.querySelectorAll('.oyl-map-tiles [data-oyl-kept-visible]');
        expect(kept).toHaveLength(1);
        const block = kept[0];
        // A lead, a real list, and a closing line, in that order.
        expect([...(block?.children ?? [])].map((each) => each.tagName)).toEqual(['P', 'UL', 'P']);
        const parts = [...(block?.querySelectorAll(':scope > p, :scope > ul > li') ?? [])];
        expect(parts.map((each) => each.tagName)).toEqual([
          'P',
          'LI',
          'LI',
          'LI',
          ...(terrain === undefined ? [] : ['LI']),
          ...(ours ? ['LI'] : []),
          'P',
        ]);
        const said = parts.map((each) => each.textContent ?? '').join(' ');
        expect(sentences(said)).toEqual(sentences(paragraphBefore3646(host, terrain, ours)));
        mounted.unmount();
      });
    }
  }

  it('puts the switch, and what became of a press, above the sentences — #4848', async () => {
    const mounted = await settings(disk(), PUBLISHED);
    const toggle = toggleIn(mounted);
    await act(async () => {
      toggle?.click();
      await Promise.resolve();
    });
    // The order a screen reader reads them in is the order on the page.
    const panel = mounted.container.querySelector('.oyl-map-tiles');
    const parts = ['h3', '[role="switch"]', '.oyl-status', '[data-oyl-kept-visible]'];
    const order = [...(panel?.querySelectorAll(parts.join(', ')) ?? [])].map((each) =>
      parts.find((part) => each.matches(part)),
    );
    expect(order).toEqual(parts);
    expect(panel?.querySelector('.oyl-status')?.textContent).toContain(ANNOUNCEMENTS_SAVED);

    // On the switch itself, a screen reader hears the first of the sentences below it.
    const lead = document.getElementById(toggle?.getAttribute('aria-describedby') ?? '');
    expect(lead?.textContent).toBe(
      'When this is on, opening a ride that has GPS asks tiles.openzigs.com for the map around where you rode.',
    );
    mounted.unmount();
  });
});

/**
 * The AI analysis group — #3646: ADR 0040 D-11's disclosure once, above every
 * control it governs, and each control naming it as its description.
 */
describe('the AI analysis group says where the text goes once — #3646', () => {
  function maskedWordsOver(kept: Map<string, readonly string[]>): MaskedWordsPort {
    const rider = athleteId('ai-rider');
    const row = (words: readonly string[]): AthleteRecord => ({
      id: rider,
      displayName: 'You',
      createdAt: unixSeconds(1_790_000_000),
      maskedWords: words,
    });
    return {
      athleteId: rider,
      store: {
        getAthlete: () => Promise.resolve(row(kept.get('words') ?? [])),
        setAthleteMaskedWords: (_id, words) => {
          kept.set('words', words);
          return Promise.resolve(row(words));
        },
      },
    };
  }

  async function aiGroup(
    riderText: RiderTextPort,
    maskedWords: MaskedWordsPort,
  ): Promise<Awaited<ReturnType<typeof mount>>> {
    const mounted = await mount(
      <SettingsView
        selection="ai-analysis"
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        riderText={riderText}
        maskedWords={maskedWords}
      />,
    );
    for (let attempt = 0; attempt < 20; attempt += 1) {
      if (
        mounted.container.querySelector('textarea') !== null &&
        mounted.container.querySelector('input[type="file"]') !== null &&
        mounted.container.querySelector('.oyl-masked-words input') !== null
      ) {
        break;
      }
      await settle();
    }
    return mounted;
  }

  it('says each of its three sentences exactly once, before the goals box and the document picker', async () => {
    const mounted = await aiGroup(memoryRiderText().port, maskedWordsOver(new Map()));
    const text = mounted.container.textContent ?? '';
    for (const sentence of RIDER_TEXT_KEPT_VISIBLE) {
      expect(text.split(sentence).length - 1, sentence).toBe(1);
    }
    const disclosure = mounted.container.querySelector(`#${RIDER_TEXT_DISCLOSURE_ID}`);
    expect(disclosure?.hasAttribute('data-oyl-kept-visible')).toBe(true);
    const follows = (control: Element | null): boolean =>
      disclosure !== null &&
      control !== null &&
      (disclosure.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    // Above both controls it governs…
    expect(follows(mounted.container.querySelector('textarea')), 'the goals box').toBe(true);
    expect(follows(mounted.container.querySelector('input[type="file"]')), 'the picker').toBe(true);
    // …and after Words to mask, whose box stays the group's first control and
    // above a phone's fold (`browser/controls-first.browser.spec.ts`).
    const masking = mounted.container.querySelector('.oyl-masked-words input');
    expect(masking, 'no masking box').not.toBeNull();
    expect(mounted.container.querySelector('input, textarea, select')).toBe(masking);
    expect(follows(masking), 'the masking box').toBe(false);
    // The goals box and the document picker each name it as their description.
    for (const control of [
      mounted.container.querySelector('textarea'),
      mounted.container.querySelector('input[type="file"]'),
    ]) {
      expect((control?.getAttribute('aria-describedby') ?? '').split(' ')).toContain(
        RIDER_TEXT_DISCLOSURE_ID,
      );
    }
    mounted.unmount();
  });

  it('still keeps goals and a masked word, read back through their ports after a remount', async () => {
    const riderText = memoryRiderText();
    const words = new Map<string, readonly string[]>();
    const first = await aiGroup(riderText.port, maskedWordsOver(words));
    const area = first.container.querySelector('textarea');
    if (area === null) throw new Error('no goals box');
    await typeIntoTextArea(area, 'A century in June.');
    if (area.form === null) throw new Error('no goals form');
    await submitForm(area.form);
    await settle();
    const input = first.container.querySelector<HTMLInputElement>('.oyl-masked-words input');
    const form = first.container.querySelector<HTMLFormElement>('.oyl-masked-words form');
    if (input === null || form === null) throw new Error('no masked words form');
    await typeInto(input, 'Kestrel Farm');
    await submitForm(form);
    await settle();
    first.unmount();

    const second = await aiGroup(riderText.port, maskedWordsOver(words));
    expect(second.container.querySelector('textarea')?.value).toBe('A century in June.');
    expect(
      (await riderText.port.store.getRiderText(riderText.port.athleteId, 'goal', GOALS_KEY))?.text,
    ).toBe('A century in June.');
    expect(
      (await maskedWordsOver(words).store.getAthlete(athleteId('ai-rider')))?.maskedWords,
    ).toEqual(['Kestrel Farm']);
    expect(second.container.textContent).toContain('Kestrel Farm');
    second.unmount();
  });
});

/**
 * The rider's kit colour — #623's second half.
 *
 * A radio group of the fixed palette, each option its NAME, the current choice
 * always shown (ADR 0020 D-3), and the narrow write's `undefined` branched on
 * the way `UNITS_NO_ATHLETE` is.
 */
describe('the kit colour — #623', () => {
  function kitPort(answer: 'row' | 'nobody' | 'throws', writes: KitColour[]): AthleteKitColourPort {
    return {
      athleteId: OWNER,
      store: {
        setAthleteKitColour: (id, kitColour): Promise<AthleteRecord | undefined> => {
          writes.push(kitColour);
          if (answer === 'throws') return Promise.reject(new Error('the disk is full'));
          return Promise.resolve(
            answer === 'nobody'
              ? undefined
              : { id, displayName: 'You', createdAt: 0 as AthleteRecord['createdAt'], kitColour },
          );
        },
      },
    };
  }

  function kitRadios(container: HTMLElement): HTMLInputElement[] {
    return queryAll<HTMLInputElement>(container, 'input[type="radio"][name="oyl-kit"]');
  }

  async function mountWith(
    props: { kit?: AthleteKitColourPort; kitColour?: KitColour },
    told: (KitColour | undefined)[],
  ) {
    return mount(
      <SettingsView
        selection="you"
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        {...props}
        onKitColourChange={(chosen) => {
          told.push(chosen);
        }}
      />,
    );
  }

  it('offers every palette entry by name, in the palette’s order, the house kit first', async () => {
    const mounted = await mountWith({ kit: kitPort('row', []) }, []);
    const options = kitRadios(mounted.container);

    expect(options.map((radio) => radio.value)).toEqual([...KIT_COLOURS]);
    for (const radio of options) {
      const label = radio.closest('label');
      // A NAME, not only a swatch — and the swatch is hidden from assistive technology.
      expect(label?.textContent).toContain(KIT_PALETTE[radio.value as KitColour].name);
      expect(label?.querySelector('.oyl-kit__swatch')?.getAttribute('aria-hidden')).toBe('true');
    }
    expect(mounted.container.querySelector('legend')?.textContent).toBeTruthy();
    mounted.unmount();
  });

  it('shows the house kit chosen for a rider who never chose, and the stored choice otherwise', async () => {
    const unchosen = await mountWith({ kit: kitPort('row', []) }, []);
    expect(
      kitRadios(unchosen.container)
        .filter((radio) => radio.checked)
        .map((r) => r.value),
    ).toEqual(['house']);
    unchosen.unmount();

    const chosen = await mountWith({ kit: kitPort('row', []), kitColour: 'purple' }, []);
    expect(
      kitRadios(chosen.container)
        .filter((radio) => radio.checked)
        .map((r) => r.value),
    ).toEqual(['purple']);
    chosen.unmount();
  });

  it('writes the choice, then tells the shell what landed, and says it was saved', async () => {
    const writes: KitColour[] = [];
    const told: (KitColour | undefined)[] = [];
    const mounted = await mountWith({ kit: kitPort('row', writes) }, told);

    await act(async () => {
      kitRadios(mounted.container)
        .find((radio) => radio.value === 'lime')
        ?.click();
      await Promise.resolve();
    });
    await settle();

    expect(writes).toEqual(['lime']);
    expect(told).toEqual(['lime']);
    expect(mounted.container.textContent).toContain(KIT_SAVED);
    mounted.unmount();
  });

  it('does not tell the shell when the store wrote nothing, and says so', async () => {
    const told: (KitColour | undefined)[] = [];
    const mounted = await mountWith({ kit: kitPort('nobody', []) }, told);

    await act(async () => {
      kitRadios(mounted.container)
        .find((radio) => radio.value === 'green')
        ?.click();
      await Promise.resolve();
    });
    await settle();

    expect(told).toEqual([]);
    const text = mounted.container.textContent ?? '';
    expect(text).toContain(KIT_NO_ATHLETE);
    expect(text).not.toContain(KIT_SAVED);
    mounted.unmount();
  });

  it('names a failed write rather than swallowing it', async () => {
    const told: (KitColour | undefined)[] = [];
    const mounted = await mountWith({ kit: kitPort('throws', []) }, told);

    await act(async () => {
      kitRadios(mounted.container)
        .find((radio) => radio.value === 'green')
        ?.click();
      await Promise.resolve();
    });
    await settle();

    expect(told).toEqual([]);
    expect(mounted.container.textContent).toContain('the disk is full');
    mounted.unmount();
  });

  /*
   * The owner's ruling of 2026-09-28: with no store the control is ABSENT, as
   * the units' and the weight's are, and nothing is offered "for this visit".
   * The two cases are each other's control: the same markup must render the
   * five radios with a port and none without it.
   */
  it('with no store, offers no choice at all and says why, as the units and the weight do', async () => {
    const mounted = await mountWith({}, []);

    expect(kitRadios(mounted.container)).toEqual([]);
    expect(mounted.container.querySelector('fieldset.oyl-kit')).toBeNull();
    const heading = mounted.container.querySelector('#oyl-kit-heading');
    expect(heading?.textContent).toBe('Your kit');
    const warning = [...mounted.container.querySelectorAll('.oyl-status--warning')].find(
      (element) => (element.textContent ?? '').includes(KIT_NO_STORE),
    );
    expect(warning).toBeDefined();
    const text = mounted.container.textContent ?? '';
    // No ⓘ explaining a choice that is not on offer (#1031; a "More about your
    // kit" until then), and never "kept".
    expect(text).not.toContain('Help with Your kit');
    expect(text).not.toContain(KIT_KEPT);
    mounted.unmount();
  });

  it('with a store, offers the five and says the choice is kept with the rider’s rides', async () => {
    const mounted = await mountWith({ kit: kitPort('row', []) }, []);
    expect(kitRadios(mounted.container)).toHaveLength(KIT_COLOURS.length);
    expect(mounted.container.textContent).toContain(KIT_KEPT);
    expect(mounted.container.textContent).not.toContain(KIT_NO_STORE);
    mounted.unmount();
  });
});

describe('appearance — #672', () => {
  /** A device's `localStorage`, with the third method the palette needs. */
  function themeDisk(): {
    readonly store: ThemeStorage;
    readonly values: Map<string, string>;
    refuse: boolean;
  } {
    const values = new Map<string, string>();
    const disk = {
      values,
      refuse: false,
      store: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => {
          if (disk.refuse) throw new DOMException('full', 'QuotaExceededError');
          values.set(key, value);
        },
        removeItem: (key: string) => {
          if (disk.refuse) throw new DOMException('full', 'QuotaExceededError');
          values.delete(key);
        },
      },
    };
    return disk;
  }

  async function mountWith(
    store: ThemeStorage,
    options: { readonly keepHeld?: boolean } = {},
  ): Promise<Awaited<ReturnType<typeof mount>>> {
    document.documentElement.removeAttribute('data-theme');
    if (options.keepHeld !== true) {
      document.documentElement.removeAttribute(THEME_OVERRIDE_ATTRIBUTE);
    }
    return mount(
      <SettingsView
        selection="look-and-sound"
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        themeStorage={store}
      />,
    );
  }

  function radio(container: HTMLElement, label: string): HTMLInputElement {
    const found = [...container.querySelectorAll<HTMLInputElement>('input[name="oyl-theme"]')].find(
      (input) => input.closest('label')?.textContent?.trim() === label,
    );
    if (found === undefined) throw new Error(`no "${label}" choice`);
    return found;
  }

  it('offers three choices as native radios in one group, dark by default (#992)', async () => {
    const { store } = themeDisk();
    const mounted = await mountWith(store);
    const radios = [
      ...mounted.container.querySelectorAll<HTMLInputElement>('input[name="oyl-theme"]'),
    ];
    expect(radios.map((input) => input.closest('label')?.textContent?.trim())).toEqual([
      'Match this device',
      'Light',
      'Dark',
    ]);
    expect(radios.every((input) => input.type === 'radio')).toBe(true);
    expect(radios.find((input) => input.checked)?.value).toBe('dark');
    expect(radios[0]?.closest('fieldset')?.querySelector('legend')?.textContent).toBe(
      'Light or dark?',
    );
    mounted.unmount();
  });

  it('applies a choice to this page at once and keeps it on the device', async () => {
    const { store, values } = themeDisk();
    const mounted = await mountWith(store);
    await act(async () => {
      radio(mounted.container, 'Light').click();
      await Promise.resolve();
    });
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(values.get(THEME_STORAGE_KEY)).toBe('light');
    expect(mounted.container.textContent).toContain(ANNOUNCEMENTS_SAVED);

    await act(async () => {
      radio(mounted.container, 'Dark').click();
      await Promise.resolve();
    });
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(values.get(THEME_STORAGE_KEY)).toBe('dark');

    // #992: following the device is a stored word, because NO stored value is
    // now the dark default.
    await act(async () => {
      radio(mounted.container, 'Match this device').click();
      await Promise.resolve();
    });
    expect(values.get(THEME_STORAGE_KEY)).toBe('device');
    mounted.unmount();
  });

  it('reads a stored choice back when the screen is opened again', async () => {
    const { store, values } = themeDisk();
    values.set(THEME_STORAGE_KEY, 'dark');
    const mounted = await mountWith(store);
    expect(radio(mounted.container, 'Dark').checked).toBe(true);
    mounted.unmount();
  });

  it('still changes this page where the device will not keep it, and says so', async () => {
    const disk = themeDisk();
    disk.refuse = true;
    const mounted = await mountWith(disk.store);
    await act(async () => {
      radio(mounted.container, 'Light').click();
      await Promise.resolve();
    });
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(mounted.container.textContent).toContain(ANNOUNCEMENTS_NOT_KEPT);
    mounted.unmount();
  });

  it('holds a refused choice for the page’s life, over an OLDER stored one (#744’s review)', async () => {
    // A full quota: the device still holds Light from before, and will not
    // take Dark. The page is Dark, and says so again when the screen reopens,
    // because the inline script and the module both read the held choice
    // before storage (`theme-selection.test.ts` holds the device-change half).
    const disk = themeDisk();
    disk.values.set(THEME_STORAGE_KEY, 'light');
    disk.refuse = true;
    const mounted = await mountWith(disk.store);
    await act(async () => {
      radio(mounted.container, 'Dark').click();
      await Promise.resolve();
    });
    expect(document.documentElement.getAttribute(THEME_OVERRIDE_ATTRIBUTE)).toBe('dark');
    expect(disk.values.get(THEME_STORAGE_KEY)).toBe('light');
    mounted.unmount();

    const reopened = await mountWith(disk.store, { keepHeld: true });
    expect(radio(reopened.container, 'Dark').checked).toBe(true);
    reopened.unmount();
    document.documentElement.removeAttribute(THEME_OVERRIDE_ATTRIBUTE);
  });

  it('says the ride screen does not change, beside the control', async () => {
    const mounted = await mountWith(themeDisk().store);
    expect(mounted.container.textContent).toContain(APPEARANCE_STAYS_HERE);
    mounted.unmount();
  });

  it('says a device that has not chosen starts dark, and keeps every choice’s sentence (#992)', async () => {
    const mounted = await mountWith(themeDisk().store);
    // #1031: in the Appearance section's ⓘ, where "More about light and dark" was.
    const more = [...mounted.container.querySelectorAll('details.oyl-section-help')].find(
      (details) => details.querySelector('summary')?.textContent === 'Help with Appearance',
    );
    expect(more?.textContent).toContain(APPEARANCE_STARTS_DARK);
    expect(more?.textContent).toContain(
      'Light or dark as this device is set, and it changes when the device does.',
    );
    mounted.unmount();
  });
});

/** The paint of the rider's bicycle — #5046, shaped as the kit colour's panel above. */
describe('the bicycle’s paint — #5046', () => {
  const told: (BicyclePaint | undefined)[] = [];
  beforeEach(() => {
    told.length = 0;
  });

  /** A port that answers as told, `lands` being what the row then holds. */
  function port(
    writes: BicyclePaint[],
    answer: (asked: BicyclePaint) => Promise<BicyclePaint | undefined>,
  ): AthleteBicyclePaintPort {
    return {
      athleteId: OWNER,
      store: {
        setAthleteBicyclePaint: async (id, asked) => {
          writes.push(asked);
          const lands = await answer(asked);
          return lands === undefined
            ? undefined
            : { id, displayName: 'You', createdAt: 0 as never, bicyclePaint: lands };
        },
      },
    };
  }

  async function panel(
    bicycle: AthleteBicyclePaintPort | undefined,
    bicyclePaint?: BicyclePaint,
    press?: BicyclePaint,
  ): Promise<{ readonly checked: readonly string[]; readonly text: string }> {
    const mounted = await mount(
      <SettingsView
        selection="you"
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        bicycle={bicycle}
        bicyclePaint={bicyclePaint}
        onBicyclePaintChange={(chosen) => {
          told.push(chosen);
        }}
      />,
    );
    const radios = queryAll<HTMLInputElement>(mounted.container, 'input[name="oyl-bicycle"]');
    if (press !== undefined) {
      await act(async () => {
        radios.find((radio) => radio.value === press)?.click();
        await Promise.resolve();
      });
      await settle();
    }
    const seen = {
      checked: radios.filter((radio) => radio.checked).map((radio) => radio.value),
      text:
        mounted.container.querySelector('[aria-labelledby="oyl-bicycle-heading"]')?.textContent ??
        '',
    };
    mounted.unmount();
    return seen;
  }

  const lands = (asked: BicyclePaint): Promise<BicyclePaint> => Promise.resolve(asked);

  it('shows green and white for a rider who never chose or whose row says something unknown, and the choice otherwise', async () => {
    expect((await panel(port([], lands))).checked).toEqual(['green-white']);
    expect((await panel(port([], lands), 'pink' as never)).checked).toEqual(['green-white']);
    expect((await panel(port([], lands), 'black-green')).checked).toEqual(['black-green']);
  });

  it('writes the choice, tells the shell what landed, and says it was saved', async () => {
    const writes: BicyclePaint[] = [];
    const landed = port(writes, () => Promise.resolve('white-green'));
    expect((await panel(landed, undefined, 'black-green')).text).toContain(BICYCLE_WORDS.saved);
    expect(writes).toEqual(['black-green']);
    // What the row holds, not what was pressed.
    expect(told).toEqual(['white-green']);
  });

  it('tells the shell nothing, and the rider why, when the store wrote nothing or failed', async () => {
    const nobody = port([], () => Promise.resolve(undefined));
    const nowhere = (await panel(nobody, undefined, 'black-green')).text;
    expect(nowhere).toContain(BICYCLE_WORDS.failed(BICYCLE_WORDS.noAthlete));
    const full = port([], () => Promise.reject(new Error('the disk is full')));
    const failed = (await panel(full, undefined, 'white-green')).text;
    expect(failed).toContain(BICYCLE_WORDS.failed('the disk is full'));
    for (const text of [nowhere, failed]) expect(text).not.toContain(BICYCLE_WORDS.saved);
    expect(told).toEqual([]);
  });

  it('offers no choice with no store to keep it in, and says which bicycle that is', async () => {
    const { checked, text } = await panel(undefined, 'black-green');
    expect(checked).toEqual([]);
    expect(text).toContain(BICYCLE_WORDS.noStore);
    expect(text).not.toContain(BICYCLE_WORDS.legend);
  });
});

describe('the groups — #3642', () => {
  /** The chosen group's title, and the `h3` of every section inside it, in order. */
  async function group(id: SettingsGroupId): Promise<{ title: string; sections: string[] }> {
    const { port } = recordingPort();
    const mounted = await mount(
      <SettingsView
        selection={id}
        port={port}
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
      />,
    );
    const cards = queryAll<HTMLElement>(mounted.container, '.oyl-settings-card');
    expect(cards, `${id}: one card, the chosen group's`).toHaveLength(1);
    const card = cards[0];
    const seen = {
      // The group's `h2`, at the head of the pane over its card.
      title: document.getElementById('oyl-selected-heading')?.textContent ?? '',
      sections: queryAll<HTMLElement>(card ?? mounted.container, 'h3').map(
        (heading) => heading.textContent ?? '',
      ),
    };
    mounted.unmount();
    return seen;
  }

  it('puts every section in the group #3642 names, in its order, under the group’s label', async () => {
    const expected: Readonly<Record<SettingsGroupId, readonly string[]>> = {
      // #3645: and where thresholds are set, last.
      you: [
        'Units',
        'Your weight',
        // #5170: the three a picture shows, together beside it.
        'Your rider',
        'Your kit',
        'Your bicycle',
        'Calorie estimate from heart rate',
        'Your thresholds',
      ],
      // #3644: "Sounds" is "Ride sounds", not to be read as the menus'.
      'look-and-sound': ['Appearance', 'Menu sounds', 'Music', 'Ride sounds', 'Announcements'],
      'ride-screen': ['Ride HUD', 'Ride screen readings'],
      // #3645: one Draft section, and the assists named as help.
      'games-and-world': ['Game world', 'Draft', 'Help in Delivery', 'Help in a lap race'],
      maps: ['Ride map'],
      'ai-analysis': ['Words to mask', 'Goals and notes', 'Documents for the analysis'],
      'workout-goals': ['Workout goals'],
      'server-and-storage': ['Instance', 'Storage'],
    };
    for (const id of SETTINGS_GROUP_IDS) {
      const seen = await group(id);
      const label = SETTINGS_GROUPS.find((candidate) => candidate.id === id)?.label(
        EVERYTHING_OFFERED,
      );
      expect(seen.title, id).toBe(label);
      expect(seen.sections, id).toEqual(expected[id]);
    }
  });
});

describe('#1440 — each unit system reads in its own round numbers', () => {
  function disk(): { readonly store: PreferenceStorage } {
    const values = new Map<string, string>();
    return {
      store: {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => {
          values.set(key, value);
        },
      },
    };
  }

  function climbLabels(container: HTMLElement): string[] {
    return [...container.querySelectorAll<HTMLLabelElement>('#oyl-announce-climb label')].map(
      (label) => label.textContent?.trim() ?? '',
    );
  }

  it('offers an imperial rider 500 ft, 1000 ft, 0.25 mi and 0.5 mi ahead of a climb', async () => {
    const mounted = await mount(
      <SettingsView
        selection="look-and-sound"
        units="imperial"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        announcements={disk().store}
      />,
    );
    expect(climbLabels(mounted.container)).toStrictEqual([
      'never',
      '500 ft before it starts',
      '1000 ft before it starts',
      '0.25 mi before it starts',
      '0.5 mi before it starts',
    ]);
    mounted.unmount();
  });

  it('offers a metric rider 100, 250, 500 and 1000 m, as before', async () => {
    const mounted = await mount(
      <SettingsView
        selection="look-and-sound"
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        announcements={disk().store}
      />,
    );
    expect(climbLabels(mounted.container)).toStrictEqual([
      'never',
      '100 m before it starts',
      '250 m before it starts',
      '500 m before it starts',
      '1000 m before it starts',
    ]);
    mounted.unmount();
  });

  it('shows a step saved in imperial as the nearest metric one', async () => {
    const { store } = disk();
    writeAnnouncementPreference(store, {
      ...DEFAULT_ANNOUNCEMENTS,
      climbLeadMetres: 0.5 * 1609.344,
    });
    const mounted = await mount(
      <SettingsView
        selection="look-and-sound"
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
        announcements={store}
      />,
    );
    const chosen = mounted.container.querySelector<HTMLInputElement>(
      '#oyl-announce-climb input:checked',
    );
    expect(chosen?.closest('label')?.textContent?.trim()).toBe('1000 m before it starts');
    mounted.unmount();
  });

  it('names no converted assumed weight to an imperial rider', async () => {
    const { port } = massPort();
    const mounted = await mount(
      <SettingsView
        selection="you"
        units="imperial"
        onUnitsChange={() => undefined}
        mass={port}
        onRiderMassChange={() => undefined}
      />,
    );
    await settle();
    const ids = (massBox(mounted.container).getAttribute('aria-describedby') ?? '').split(' ');
    expect(ids.map((id) => document.getElementById(id)?.textContent)).toStrictEqual([
      'Leave it blank to go back to the assumed weight.',
    ]);
    expect(mounted.container.textContent).toContain(
      'You have not entered one, so rides use an assumed weight.',
    );
    expect(mounted.container.textContent).not.toContain('156.5');
    mounted.unmount();
  });

  it('still names 71.0 kg to a metric rider, in both sentences', async () => {
    const { port } = massPort();
    const mounted = await mount(
      <SettingsView
        selection="you"
        units="metric"
        onUnitsChange={() => undefined}
        mass={port}
        onRiderMassChange={() => undefined}
      />,
    );
    await settle();
    expect(mounted.container.textContent).toContain(
      'Leave it blank to go back to the assumed 71.0 kg.',
    );
    expect(mounted.container.textContent).toContain(
      'You have not entered one, so rides use an assumed 71.0 kg.',
    );
    mounted.unmount();
  });

  it('starts the blank weight box’s steps from a round 155 lb, not 156.5', async () => {
    const { port } = massPort();
    const mounted = await mount(
      <SettingsView
        selection="you"
        units="imperial"
        onUnitsChange={() => undefined}
        mass={port}
        onRiderMassChange={() => undefined}
      />,
    );
    await settle();
    const increase = queryAll<HTMLButtonElement>(mounted.container, 'button').find(
      (button) => button.getAttribute('aria-label') === 'Increase weight',
    );
    if (increase === undefined) throw new Error('no Increase weight button');
    await activateWithKeyboard(increase);
    expect(massBox(mounted.container).value).toBe('155.0');
    mounted.unmount();
    expect(assumedWeightStart('metric')).toBe(71);
  });
});
