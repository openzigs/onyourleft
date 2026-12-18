// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The Instance screen's section for a hosted model service on the rider's own
 * key (#1251), mounted through the real shell at the real route — which is
 * where a rider meets it, and what goes red if the shell stops handing the
 * port on. The instance is scripted (`hosted-settings-testing.ts`); the real
 * port against a real instance is `hosted-settings.test.ts`.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { ACCOUNT_UNCONFIRMED_TEXT } from '../instance/account-unconfirmed';
import type { HeldSealedSession, InstanceState } from '../instance/instance-port';
import { scriptedInstance } from '../instance/testing';
import { AppShell } from '../shell/AppShell';
import type { CapabilityProbe } from '../support/bluetooth-support';
import {
  activateWithKeyboard,
  mount,
  queryAll,
  settle,
  submitForm,
  typeInto,
  type Mounted,
} from '../testing/mount';
import {
  HOSTED_AGREED,
  HOSTED_KEY_CHANGED,
  HOSTED_AGREED_TEXT,
  HOSTED_CHANGE_UNKNOWN,
  HOSTED_KEY_OPERATOR_CAN_READ,
  HOSTED_KEY_REMOVED,
  HOSTED_KEY_SEALED_ONLY,
  HOSTED_KEY_STORED,
  HOSTED_NO_KEY,
  HOSTED_PANEL_HEADING,
  HOSTED_PANEL_LEAD,
  HOSTED_REMOVE_BUTTON,
  HOSTED_STORE_BUTTON,
  HOSTED_TEST_BUTTON,
  HOSTED_TEST_UNREADABLE,
  HOSTED_UNREADABLE,
  HOSTED_WITHDRAWN,
  hostedAgreeLabel,
  hostedConsentElsewhere,
  hostedConsentMoved,
  hostedConsentWithoutKey,
  hostedInstanceConsent,
  hostedKeyHeldText,
  hostedTestText,
  hostedWithdrawLabel,
} from './hosted-consent';
import { createHostedSettingsPort } from './hosted-settings';
import {
  SCRIPTED_HOSTED_KEY,
  scriptedHostedSettings,
  type ScriptedHostedSettings,
} from './hosted-settings-testing';

const NO_BLUETOOTH: CapabilityProbe = { bluetooth: undefined, secureContext: true };
const ENDPOINT = SCRIPTED_HOSTED_KEY.origin;
const KEY = 'sk-test-0123456789abcdefghijklmnopqrstuv';

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  globalThis.location.hash = '';
});

async function open(
  scripted: ScriptedHostedSettings | undefined,
  connected = true,
  state?: InstanceState,
): Promise<void> {
  // #3650: once connected, the section that holds the panel; before, the one flow.
  globalThis.location.hash = '#/settings/instance/selected/hosted-model';
  mounted = await mount(
    <AppShell
      capabilities={NO_BLUETOOTH}
      instance={scriptedInstance({ connected, ...(state === undefined ? {} : { state }) }).port}
      {...(scripted === undefined ? {} : { hostedSettings: scripted.port })}
    />,
  );
  await settle();
}

function panel(): HTMLElement | undefined {
  return queryAll<HTMLElement>(document.body, 'section').find(
    (each) => each.querySelector('h2')?.textContent === HOSTED_PANEL_HEADING,
  );
}

const text = (): string => panel()?.textContent ?? '';

function button(label: string): HTMLButtonElement {
  const found = queryAll<HTMLButtonElement>(panel()!, 'button').find(
    (each) => each.textContent === label,
  );
  if (found === undefined) throw new Error(`no button "${label}"`);
  return found;
}

function field(label: string): HTMLInputElement {
  const named = queryAll<HTMLLabelElement>(panel()!, 'label').find((each) =>
    each.textContent?.startsWith(label),
  );
  const input = named === undefined ? null : document.getElementById(named.htmlFor);
  if (!(input instanceof HTMLInputElement)) throw new Error(`no field "${label}"`);
  return input;
}

function agreeBox(): HTMLInputElement | undefined {
  return queryAll<HTMLInputElement>(panel()!, 'input[type="checkbox"]')[0];
}

async function storeKey(address = `${ENDPOINT}/v1`, reasoning = ''): Promise<void> {
  await typeInto(field('The service’s address'), address);
  await typeInto(field('The model’s name'), 'a-model');
  await typeInto(field('Your key'), KEY);
  await typeInto(field('Tokens the model may spend'), reasoning);
  await submitForm(panel()!.querySelector('form')!);
  await settle();
}

describe('where the section is drawn', () => {
  it('is on the Instance screen for a device signed in, and asks the instance what it holds', async () => {
    const scripted = scriptedHostedSettings();
    await open(scripted);
    expect(panel()).toBeDefined();
    expect(text()).toContain(HOSTED_PANEL_LEAD);
    expect(text()).toContain(HOSTED_NO_KEY);
    expect(scripted.presses).toStrictEqual(['read']);
  });

  it('is not drawn, and asks nothing, for a device signed in to no instance', async () => {
    const scripted = scriptedHostedSettings();
    await open(scripted, false);
    expect(panel()).toBeUndefined();
    expect(scripted.presses).toStrictEqual([]);
  });

  it.each([
    ['whose sign-in the instance no longer accepts', 'signed-out'],
    ['whose instance does not answer', 'unreachable'],
  ] as const)('is not drawn, and asks nothing, for a device %s', async (_name, kind) => {
    const scripted = scriptedHostedSettings();
    await open(scripted, true, { kind, origin: 'https://ride.example' });
    expect(document.body.textContent).toContain('Not signed in');
    expect(panel()).toBeUndefined();
    expect(scripted.presses).toStrictEqual([]);
  });

  it('is not drawn where the shell was handed no port', async () => {
    await open(undefined);
    expect(panel()).toBeUndefined();
  });

  it('says why when the instance could not be asked, and offers no form to type a key into', async () => {
    const scripted = scriptedHostedSettings();
    scripted.failNext = 'This needs the instance’s card.';
    await open(scripted);
    expect(text()).toContain('This needs the instance’s card.');
    expect(queryAll(panel()!, 'input')).toHaveLength(0);
  });
});

describe('storing a key', () => {
  it('says who could read it and how it travels BESIDE the key box, before anything is stored', async () => {
    await open(scriptedHostedSettings());
    const key = field('Your key');
    expect(key.type).toBe('password');
    const hint = document.getElementById(key.getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toBe(`${HOSTED_KEY_OPERATOR_CAN_READ} ${HOSTED_KEY_SEALED_ONLY}`);
    expect(hint?.closest('details')).toBeNull();
  });

  it('sends what was typed, shows what the instance holds, and empties the key box', async () => {
    const scripted = scriptedHostedSettings();
    await open(scripted);
    await storeKey(`${ENDPOINT}/v1`, '2048');
    expect(scripted.lastAnswers).toStrictEqual({
      address: `${ENDPOINT}/v1`,
      model: 'a-model',
      key: KEY,
      reasoningTokens: '2048',
    });
    expect(text()).toContain(HOSTED_KEY_STORED);
    expect(text()).toContain(hostedKeyHeldText({ ...SCRIPTED_HOSTED_KEY, reasoningTokens: 2048 }));
    expect(field('Your key').value).toBe('');
    expect(document.body.innerHTML).not.toContain(KEY);
  });

  it('keeps what was typed, and shows the reason, when the key was not stored', async () => {
    const scripted = scriptedHostedSettings();
    await open(scripted);
    scripted.failNext = 'Your instance did not accept that.';
    await storeKey();
    expect(text()).toContain('Your instance did not accept that.');
    expect(text()).toContain(HOSTED_NO_KEY);
    expect(field('The model’s name').value).toBe('a-model');
  });

  it('removes a key the rider stored, and offers no removal of the operator’s own', async () => {
    const scripted = scriptedHostedSettings({ key: SCRIPTED_HOSTED_KEY, consent: null });
    await open(scripted);
    await activateWithKeyboard(button(HOSTED_REMOVE_BUTTON));
    await settle();
    expect(scripted.presses).toStrictEqual(['read', 'remove']);
    expect(text()).toContain(HOSTED_KEY_REMOVED);
    expect(text()).toContain(HOSTED_NO_KEY);
    mounted?.unmount();
    await open(
      scriptedHostedSettings({
        key: { ...SCRIPTED_HOSTED_KEY, setBy: 'operator-command' },
        consent: null,
      }),
    );
    expect(queryAll(panel()!, 'button').map((each) => each.textContent)).not.toContain(
      HOSTED_REMOVE_BUTTON,
    );
    expect(text()).toContain('The operator’s command set this account’s key');
  });
});

describe('agreeing', () => {
  it('offers no switch, no consent and no test question while the instance holds no key', async () => {
    await open(scriptedHostedSettings());
    expect(agreeBox()).toBeUndefined();
    expect(queryAll(panel()!, 'button').map((each) => each.textContent)).toStrictEqual([
      HOSTED_STORE_BUTTON,
    ]);
  });

  it('shows the whole consent, naming the key’s service, beside a switch that is off', async () => {
    await open(scriptedHostedSettings({ key: SCRIPTED_HOSTED_KEY, consent: null }));
    const box = agreeBox();
    expect(box?.checked).toBe(false);
    expect(box?.closest('label')?.textContent?.trim()).toBe(hostedAgreeLabel(ENDPOINT));
    const consent = hostedInstanceConsent(ENDPOINT);
    const described = document.getElementById(box?.getAttribute('aria-describedby') ?? '');
    for (const sentence of [consent.headline, ...consent.paragraphs, consent.notNeeded]) {
      expect(described?.textContent).toContain(sentence);
    }
    expect(described?.closest('details')).toBeNull();
    expect(text()).toContain(consent.offUntilOn);
    // Nothing to test until it is agreed.
    expect(queryAll(panel()!, 'button').map((each) => each.textContent)).not.toContain(
      HOSTED_TEST_BUTTON,
    );
  });

  // #1935, the owner's ruling of 2026-11-03: removing the rider's key does not
  // delete the masking list while the operator's command still serves the
  // account (`apps/instance` §`hosted-settings.ts` `clearKey`), so the consent
  // says so, whichever key the instance holds. Literal on purpose: this reads
  // the words a rider is shown, not the constant they came from.
  it.each(['app', 'operator-command'] as const)(
    'says when the masking list is deleted, true where the operator’s command set the key too (key set by %s)',
    async (setBy) => {
      await open(scriptedHostedSettings({ key: { ...SCRIPTED_HOSTED_KEY, setBy }, consent: null }));
      const box = agreeBox();
      const described = document.getElementById(box?.getAttribute('aria-describedby') ?? '');
      const shown = described?.textContent ?? '';
      expect(shown).toContain(
        'Your instance deletes them when you withdraw your agreement. It also deletes them when ' +
          "you remove your key, unless the operator's command set a key for your account: then " +
          'they stay until you withdraw.',
      );
      expect(shown).not.toContain('deletes them when you withdraw or remove your key');
    },
  );

  // #3512: the instance's own key, offered to a rider with no key of their own
  // on the project's hosted instance. Literal on purpose, as above.
  it('names the service on the instance’s own key, says whose key it is and what it covers, and offers no remove', async () => {
    await open(
      scriptedHostedSettings({
        key: { ...SCRIPTED_HOSTED_KEY, setBy: 'instance-shared' },
        consent: null,
      }),
    );
    const box = agreeBox();
    const shown =
      document.getElementById(box?.getAttribute('aria-describedby') ?? '')?.textContent ?? '';
    expect(shown).toContain(
      `This sends your ride, from your instance, to ${SCRIPTED_HOSTED_KEY.origin}.`,
    );
    expect(shown).toContain(
      "This service is reached on your instance's own key, which whoever runs your instance pays for, not on a key of yours.",
    );
    // #4004: the version of 2026-12-09 names the AI pacer and AI bots, what each sends and the minutes.
    expect(shown).toContain(
      'This agreement also covers the AI pacer and the AI bots, each only once you turn it on for a ride and agree to it there.',
    );
    expect(shown).toContain('your power per kilogram, cadence and heart rate');
    expect(shown).toContain('your place in the race');
    expect(shown).toContain('counts against your monthly minutes');
    expect(shown).toContain(
      'The bike-fit check does not use this service; if it ever does, you are asked again first.',
    );
    expect(shown).not.toContain('The AI pacer, the AI bots and the bike-fit check do not use');
    expect(shown).toContain('Your instance deletes them when you withdraw your agreement.');
    expect(shown).not.toContain('It also deletes them when you remove your key');
    expect(shown).not.toContain('Your key is held by your instance');
    expect(text()).toContain('Your instance offers you its own key for');
    expect(queryAll(panel()!, 'button').map((each) => each.textContent)).not.toContain(
      HOSTED_REMOVE_BUTTON,
    );
  });

  it('offers no test button on the instance’s own key even once agreed: the test question never runs on it', async () => {
    await open(
      scriptedHostedSettings({
        key: { ...SCRIPTED_HOSTED_KEY, setBy: 'instance-shared' },
        consent: { origin: ENDPOINT },
      }),
    );
    expect(agreeBox()?.checked).toBe(true);
    expect(queryAll(panel()!, 'button').map((each) => each.textContent)).not.toContain(
      HOSTED_TEST_BUTTON,
    );
  });

  it('records the consent for the service the INSTANCE named, and withdraws it', async () => {
    const scripted = scriptedHostedSettings({ key: SCRIPTED_HOSTED_KEY, consent: null });
    await open(scripted);
    await activateWithKeyboard(agreeBox()!);
    await settle();
    expect(scripted.presses).toStrictEqual(['read', `agree ${ENDPOINT}`]);
    expect(agreeBox()?.checked).toBe(true);
    expect(text()).toContain(HOSTED_AGREED);
    expect(text()).toContain(HOSTED_AGREED_TEXT);
    expect(text()).not.toContain(hostedInstanceConsent(ENDPOINT).offUntilOn);
    await activateWithKeyboard(agreeBox()!);
    await settle();
    expect(scripted.presses.at(-1)).toBe('withdraw');
    expect(agreeBox()?.checked).toBe(false);
    expect(text()).toContain(HOSTED_WITHDRAWN);
  });

  it.each([
    ['their own key', SCRIPTED_HOSTED_KEY, 'own'],
    ['the instance’s own key', { ...SCRIPTED_HOSTED_KEY, setBy: 'instance-shared' }, 'shared'],
  ] as const)('gives the consent to %s, as the page shows it (#4250)', async (_case, key, kind) => {
    const scripted = scriptedHostedSettings({ key, consent: null });
    await open(scripted);
    await activateWithKeyboard(agreeBox()!);
    await settle();
    expect(scripted.lastAgreedKey).toBe(kind);
    expect(agreeBox()?.checked).toBe(true);
    expect(text()).toContain(HOSTED_AGREED);
  });

  it('says the agreement was not recorded when the shared key moved origin on another device, though its kind is unchanged (#4250)', async () => {
    const shared = { ...SCRIPTED_HOSTED_KEY, setBy: 'instance-shared' } as const;
    const scripted = scriptedHostedSettings({ key: shared, consent: null });
    await open(scripted);
    scripted.held = {
      key: { ...shared, origin: 'https://other.example', host: 'other.example' },
      consent: null,
    };
    await activateWithKeyboard(agreeBox()!);
    await settle();
    expect(scripted.lastAgreedKey).toBe('shared');
    expect(scripted.held.consent).toBeNull();
    expect(agreeBox()?.checked).toBe(false);
    expect(text()).toContain(HOSTED_KEY_CHANGED);
    expect(text()).not.toContain(HOSTED_AGREED);
  });

  it('says the agreement was not recorded, and shows the key the instance holds, when it changed on another device (#4250)', async () => {
    const scripted = scriptedHostedSettings({ key: SCRIPTED_HOSTED_KEY, consent: null });
    await open(scripted);
    // Removed on another device: the instance now offers its own key.
    scripted.held = { key: { ...SCRIPTED_HOSTED_KEY, setBy: 'instance-shared' }, consent: null };
    await activateWithKeyboard(agreeBox()!);
    await settle();
    expect(scripted.lastAgreedKey).toBe('own');
    expect(agreeBox()?.checked).toBe(false);
    expect(text()).toContain(HOSTED_KEY_CHANGED);
    expect(text()).not.toContain(HOSTED_AGREED);
    // The page now shows the instance's own key's words.
    expect(text()).toContain('Your instance offers you its own key for');
  });

  it('does not say it was recorded when the answer stands for another kind of key at the same service (#4250)', async () => {
    const scripted = scriptedHostedSettings({ key: SCRIPTED_HOSTED_KEY, consent: null });
    await open(scripted);
    // Changed on another device to the instance's own key at the same service,
    // and the agreement answered as standing, as an instance older than #4250
    // would record it: only the kind differs from what the page showed.
    scripted.held = { key: { ...SCRIPTED_HOSTED_KEY, setBy: 'instance-shared' }, consent: null };
    scripted.recordsAnyKey = true;
    await activateWithKeyboard(agreeBox()!);
    await settle();
    expect(scripted.lastAgreedKey).toBe('own');
    expect(scripted.held.consent).toEqual({ origin: SCRIPTED_HOSTED_KEY.origin });
    expect(text()).toContain(HOSTED_KEY_CHANGED);
    expect(text()).not.toContain(HOSTED_AGREED);
  });

  it('shows the failure, not the key-changed sentence, when the withdrawal after a changed key fails (#4250)', async () => {
    const scripted = scriptedHostedSettings({ key: SCRIPTED_HOSTED_KEY, consent: null });
    await open(scripted);
    scripted.held = { key: { ...SCRIPTED_HOSTED_KEY, setBy: 'instance-shared' }, consent: null };
    // What the port answers when its withdrawal of an older instance's record fails.
    scripted.failNext = HOSTED_CHANGE_UNKNOWN;
    await activateWithKeyboard(agreeBox()!);
    await settle();
    expect(agreeBox()?.checked).toBe(false);
    expect(text()).toContain(HOSTED_CHANGE_UNKNOWN);
    expect(text()).not.toContain(HOSTED_KEY_CHANGED);
    expect(text()).not.toContain(HOSTED_AGREED);
  });

  it('leaves the switch off, and says why, when the instance did not record it', async () => {
    const scripted = scriptedHostedSettings({ key: SCRIPTED_HOSTED_KEY, consent: null });
    await open(scripted);
    scripted.failNext = 'The list could not be sent.';
    await activateWithKeyboard(agreeBox()!);
    await settle();
    expect(agreeBox()?.checked).toBe(false);
    expect(text()).toContain('The list could not be sent.');
  });

  it('says the agreement was withdrawn when a key for another service is stored', async () => {
    const scripted = scriptedHostedSettings({
      key: SCRIPTED_HOSTED_KEY,
      consent: { origin: ENDPOINT },
    });
    await open(scripted);
    await storeKey('https://elsewhere.example/v1');
    expect(text()).toContain(hostedConsentMoved('models.example', 'elsewhere.example'));
    expect(agreeBox()?.checked).toBe(false);
    expect(agreeBox()?.closest('label')?.textContent?.trim()).toBe(
      hostedAgreeLabel('https://elsewhere.example'),
    );
  });

  it.each([
    [
      'the key is for another service',
      { key: SCRIPTED_HOSTED_KEY, consent: { origin: 'https://old.example' } },
      hostedConsentElsewhere('old.example', 'models.example'),
    ],
    [
      'no key is held',
      { key: null, consent: { origin: 'https://old.example' } },
      hostedConsentWithoutKey('old.example'),
    ],
  ] as const)('says so, and lets it be withdrawn, when %s', async (_name, held, said) => {
    const scripted = scriptedHostedSettings(held);
    await open(scripted);
    expect(text()).toContain(said);
    expect(agreeBox()?.checked ?? false).toBe(false);
    await activateWithKeyboard(button(hostedWithdrawLabel('old.example')));
    await settle();
    expect(scripted.presses.at(-1)).toBe('withdraw');
    expect(text()).not.toContain(said);
  });
});

describe('what is left of the allowance on the instance’s own key (#4319)', () => {
  const SHARED = { ...SCRIPTED_HOSTED_KEY, setBy: 'instance-shared' } as const;
  const ALLOWANCE = {
    freeWriteUps: { limit: 3, used: 1 },
    writeUps: { limit: 20, used: 5 },
    rePlans: { limit: 10, used: 10 },
    rideMinutes: { limit: 120, used: 130 },
    ceilingReached: false,
  };
  const heading = (): string | undefined =>
    queryAll<HTMLElement>(panel()!, 'h3').find(
      (each) => each.textContent === 'What you have left on your instance’s key',
    )?.textContent ?? undefined;
  const lines = (): string[] =>
    queryAll<HTMLElement>(panel()!, 'li').map((each) => each.textContent ?? '');

  // Literal on purpose: the wording is the owner's to approve, and this is what a rider reads.
  it('shows each counter the instance gives, as what is left of it, and never below none', async () => {
    await open(scriptedHostedSettings({ key: SHARED, consent: null, allowance: ALLOWANCE }));
    expect(heading()).toBeDefined();
    expect(lines()).toStrictEqual([
      'Free write-ups, given once: 2 of 3 left.',
      'Write-ups this month: 15 of 20 left.',
      'Re-plans this month: 0 of 10 left.',
      'Minutes of the AI pacer and AI bots this month: 0 of 120 left.',
    ]);
    expect(text()).not.toContain('spending limit');
  });

  it('leaves out a counter the instance does not give: no monthly write-ups, a limit of none', async () => {
    await open(
      scriptedHostedSettings({
        key: SHARED,
        consent: null,
        allowance: { ...ALLOWANCE, writeUps: null, rideMinutes: { limit: 0, used: 0 } },
      }),
    );
    expect(lines()).toStrictEqual([
      'Free write-ups, given once: 2 of 3 left.',
      'Re-plans this month: 0 of 10 left.',
    ]);
  });

  it('says the month’s spending limit is reached, beside what is left', async () => {
    await open(
      scriptedHostedSettings({
        key: SHARED,
        consent: null,
        allowance: { ...ALLOWANCE, ceilingReached: true },
      }),
    );
    expect(lines()).toHaveLength(4);
    expect(text()).toContain(
      'This instance’s hosted model has reached its spending limit for this month. It is offered again next month, and a key of your own still works.',
    );
  });

  it('says the limit is reached even where no counter is given', async () => {
    const none = { limit: 0, used: 0 };
    await open(
      scriptedHostedSettings({
        key: SHARED,
        consent: null,
        allowance: {
          freeWriteUps: none,
          writeUps: null,
          rePlans: none,
          rideMinutes: none,
          ceilingReached: true,
        },
      }),
    );
    expect(heading()).toBeDefined();
    expect(lines()).toStrictEqual([]);
    expect(text()).toContain('reached its spending limit for this month');
  });

  it('shows nothing where the instance gives no counter and its limit has room', async () => {
    const none = { limit: 0, used: 0 };
    await open(
      scriptedHostedSettings({
        key: SHARED,
        consent: null,
        allowance: {
          freeWriteUps: none,
          writeUps: null,
          rePlans: none,
          rideMinutes: none,
          ceilingReached: false,
        },
      }),
    );
    expect(heading()).toBeUndefined();
  });

  it.each([
    ['no key', { key: null, consent: null }],
    [
      'a key of the rider’s own, agreed to',
      { key: SCRIPTED_HOSTED_KEY, consent: { origin: ENDPOINT } },
    ],
    ['the instance’s own key', { key: SHARED, consent: null }],
  ] as const)(
    'shows nothing on a self-hosted instance that meters nothing: %s',
    async (_name, held) => {
      await open(scriptedHostedSettings(held));
      expect(text()).toContain(HOSTED_PANEL_LEAD);
      expect(heading()).toBeUndefined();
      expect(lines()).toStrictEqual([]);
      expect(text()).not.toContain('spending limit');
    },
  );

  it('redraws from the instance’s answer: a key of the rider’s own is never counted', async () => {
    const scripted = scriptedHostedSettings({ key: SHARED, consent: null, allowance: ALLOWANCE });
    await open(scripted);
    expect(lines()).toHaveLength(4);
    await storeKey();
    expect(scripted.presses).toStrictEqual(['read', 'store']);
    expect(heading()).toBeUndefined();
    expect(lines()).toStrictEqual([]);
  });
});

describe('the test question', () => {
  const AGREED = { key: SCRIPTED_HOSTED_KEY, consent: { origin: ENDPOINT } };

  it.each([
    ['answered', false, false],
    ['answered', true, false],
    ['no-answer', false, false],
    ['not-ready', false, false],
    ['refused', false, false],
    ['unreachable', false, false],
    ['timed-out', false, false],
    ['failed', false, false],
  ] as const)('says how it went: %s (reasoned %s)', async (result, reasoned, allowanceSet) => {
    const scripted = scriptedHostedSettings(AGREED, { result, reasoned });
    await open(scripted);
    await activateWithKeyboard(button(HOSTED_TEST_BUTTON));
    await settle();
    expect(scripted.presses).toStrictEqual(['read', 'test']);
    expect(text()).toContain(hostedTestText(result, 'models.example', { reasoned, allowanceSet }));
  });

  it('does not tell a rider who set the allowance to set it', async () => {
    const scripted = scriptedHostedSettings(
      { ...AGREED, key: { ...SCRIPTED_HOSTED_KEY, reasoningTokens: 2048 } },
      { result: 'answered', reasoned: true },
    );
    await open(scripted);
    await activateWithKeyboard(button(HOSTED_TEST_BUTTON));
    await settle();
    expect(text()).toContain('models.example answered the test question.');
    expect(text()).not.toContain('store your key again');
  });

  // #1796: a press that threw may have reached the instance, and a test
  // question that threw may have reached the service.
  it('says it cannot tell whether a change was made when a press threw, never that nothing changed', async () => {
    const scripted = scriptedHostedSettings();
    scripted.port.storeHostedKey = () => Promise.reject(new Error('the answer was lost'));
    await open(scripted);
    await storeKey();
    expect(text()).toContain(HOSTED_CHANGE_UNKNOWN);
    expect(text()).not.toContain(HOSTED_UNREADABLE);
  });

  it('never says nothing was sent when the test question threw', async () => {
    const scripted = scriptedHostedSettings(AGREED);
    scripted.port.sendHostedTestQuestion = () => Promise.reject(new Error('the answer was lost'));
    await open(scripted);
    await activateWithKeyboard(button(HOSTED_TEST_BUTTON));
    await settle();
    expect(text()).toContain(HOSTED_TEST_UNREADABLE);
    expect(text()).not.toContain('nothing was sent to a service');
  });

  it('shows the sentence when the test could not be asked', async () => {
    const scripted = scriptedHostedSettings(AGREED);
    scripted.test = { kind: 'failed', text: 'Your instance did not say how it went.' };
    await open(scripted);
    await activateWithKeyboard(button(HOSTED_TEST_BUTTON));
    await settle();
    expect(text()).toContain('Your instance did not say how it went.');
  });
});

describe('an account the hosted sign-up still holds (#3983)', () => {
  it('says to confirm the address when storing the key was held, through the production port', async () => {
    // The production port over a sealed session whose instance holds every write,
    // as `apps/instance` §`handler.ts` answers a held route.
    const held = {
      kind: 'open',
      token: 'session-token',
      account: { origin: 'https://i.example' },
      sealed: {
        call: (method: string) =>
          Promise.resolve(
            method === 'GET'
              ? { status: 200, body: { key: null, consent: null } }
              : {
                  status: 403,
                  body: { error: { code: 'account_unconfirmed', message: 'Confirm.' } },
                },
          ),
      },
    } as unknown as HeldSealedSession;
    const port = createHostedSettingsPort({
      session: () => Promise.resolve(held),
      storage: undefined,
      guard: () => Promise.resolve({ words: [], zones: [] }),
    });
    await open({ port } as unknown as ScriptedHostedSettings);
    await storeKey();
    expect(text()).toContain(ACCOUNT_UNCONFIRMED_TEXT);
    expect(text()).toContain(HOSTED_NO_KEY);
    expect(field('The model’s name').value).toBe('a-model');
  });
});
