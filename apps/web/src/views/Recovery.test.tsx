// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The Instance screen's recovery (#3742) over the scripted port in
 * `instance/testing.ts`: *Recover my account* on the Connect screen, the codes
 * panel that is hard to lose, the one-device nudge and the recovery addresses.
 * `instance/instance-port.recover.test.ts` is where the port meets a real
 * instance; this is what the screen does with its answers, read back from
 * the scripted instance the way the screen reads a real one.
 */

import { copySensitive, type SensitiveClipboardPlugin } from '@onyourleft/mobile';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SCRIPTED_FINGERPRINT, SCRIPTED_MAILED_CODE, scriptedInstance } from '../instance/testing';
import type { InstanceDevice, RecoveryAddress } from '../instance/instance-port';
import { buttonNamed, fieldLabelled, pressNamed, saidUnder } from '../testing/connect-flow';
import { appShell, scriptedAppFiles } from '../testing/app-files';
import {
  mount,
  settle,
  submitForm,
  typeInto,
  typeIntoTextArea,
  type Mounted,
} from '../testing/mount';
import { CONNECT_FLOW_TEXT } from './ConnectFlow';
import { InstanceView } from './InstanceView';
import { RECOVER_TEXT } from './RecoverAccount';
import { RECOVERY_ADDRESSES_TEXT, RECOVERY_NUDGE_TEXT } from './RecoveryAddresses';
import {
  browserCodesOut,
  codesText,
  LOSING_THE_KEY_TEXT,
  RECOVERY_CODES_TEXT,
  RecoveryCodesPanel,
  type CodesOut,
  type ShellClipboardModule,
} from './RecoveryCodes';

const CARD = `oyl-instance:https://ride.example#${SCRIPTED_FINGERPRINT}`;
const CODES = ['aaaa-bbbb-cccc-dddd', 'eeee-ffff-gggg-hhhh'];

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

function text(): string {
  return (mounted?.container.textContent ?? '').replace(/\s+/g, ' ');
}

/** Open a disclosure by its summary, as a rider does. */
async function openDisclosure(summary: string): Promise<void> {
  const found = [...(mounted?.container.querySelectorAll('summary') ?? [])].find(
    (each) => each.textContent === summary,
  );
  if (found === undefined) throw new Error(`no ${summary} disclosure`);
  await act(async () => {
    found.click();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  });
  await settle();
}

async function submitNamed(name: string): Promise<void> {
  const form = buttonNamed(name).closest('form');
  if (form === null) throw new Error(`no form for ${name}`);
  await submitForm(form);
  await settle();
}

/** Fill in the recover form and press its button. */
async function recoverWith(code: string, reset = false): Promise<void> {
  await openDisclosure(RECOVER_TEXT.summary);
  await typeIntoTextArea(fieldLabelled<HTMLTextAreaElement>(RECOVER_TEXT.cardLabel), CARD);
  await typeInto(fieldLabelled<HTMLInputElement>(RECOVER_TEXT.codeLabel), code);
  if (reset) {
    const box = mounted?.container.querySelector<HTMLInputElement>(
      '.oyl-recover input[type="checkbox"]',
    );
    await act(async () => {
      box?.click();
      await Promise.resolve();
    });
  }
  await submitNamed(RECOVER_TEXT.button);
}

const ONE_DEVICE: readonly InstanceDevice[] = [
  {
    publicKey: 'a1'.repeat(32),
    addedAt: 1_789_000_000,
    lastUsedAt: null,
    revokedAt: null,
    thisDevice: true,
  },
];

describe('Recover my account, on the Connect screen — #3742', () => {
  it('draws no form until it is opened, then sends the card, the code and the reset', async () => {
    const scripted = scriptedInstance();
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    expect(text()).toContain(RECOVER_TEXT.summary);
    expect(text()).not.toContain(RECOVER_TEXT.lead);
    await recoverWith(' aaaa-bbbb ', true);
    expect(scripted.calls).toContain(`recover ${CARD}  aaaa-bbbb  reset`);
    // The code goes as typed: the port reads it as the instance does.
    // Read back: the screen shows what the instance holds now, signed in.
    expect(mounted.container.querySelector('#oyl-instance-connected')).not.toBeNull();
  });

  it('sends no reset unless the rider asks for one', async () => {
    const scripted = scriptedInstance();
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    await recoverWith('aaaa-bbbb');
    expect(scripted.calls).toContain(`recover ${CARD} aaaa-bbbb`);
  });

  it('shows the new codes of a full reset once signed in', async () => {
    const scripted = scriptedInstance({
      recoverAnswer: { kind: 'connected', recoveryCodes: CODES },
    });
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    await recoverWith('aaaa-bbbb', true);
    expect(text()).toContain(CODES[1]);
  });

  it('says a refusal under its button, and stays on the Connect screen', async () => {
    const scripted = scriptedInstance({
      recoverAnswer: { kind: 'refused', text: 'That recovery code has been used already.' },
    });
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    await recoverWith('aaaa-bbbb');
    expect(saidUnder(RECOVER_TEXT.button)).toContain('That recovery code has been used already.');
    expect(mounted.container.querySelector('#oyl-instance-connect')).not.toBeNull();
    expect(mounted.container.querySelector('#oyl-instance-recovery')).toBeNull();
  });

  it('still shows the new codes when the sign-in after a reset failed', async () => {
    const scripted = scriptedInstance({
      recoverAnswer: { kind: 'refused', text: 'Not signed in afterwards.', recoveryCodes: CODES },
    });
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    await recoverWith('aaaa-bbbb', true);
    expect(saidUnder(RECOVER_TEXT.button)).toContain('Not signed in afterwards.');
    expect(mounted.container.querySelector('#oyl-instance-recovery')).not.toBeNull();
    expect(text()).toContain(CODES[0]);
  });

  it('keeps the codes when the rider leaves the screen before typing one back, and only until then (#3753)', async () => {
    const scripted = scriptedInstance({
      recoverAnswer: { kind: 'connected', recoveryCodes: CODES },
    });
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    await recoverWith('aaaa-bbbb', true);
    expect(text()).toContain(CODES[0]);
    // To another screen and back: the shell unmounts this one.
    mounted.unmount();
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    expect(text()).toContain(CODES[0]);
    await typeInto(
      fieldLabelled<HTMLInputElement>(RECOVERY_CODES_TEXT.typeBackLabel),
      CODES[1] ?? '',
    );
    await submitNamed(RECOVERY_CODES_TEXT.done);
    expect(text()).not.toContain(CODES[0]);
    mounted.unmount();
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    expect(text()).not.toContain(CODES[0]);
    expect(scripted.port.unkeptRecoveryCodes()).toBeUndefined();
  });

  it('keeps those new codes when the rider then connects with the card, which brings none', async () => {
    const scripted = scriptedInstance({
      recoverAnswer: { kind: 'refused', text: 'Not signed in afterwards.', recoveryCodes: CODES },
      connectAnswer: { kind: 'connected' },
    });
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    await recoverWith('aaaa-bbbb', true);
    await typeInto(fieldLabelled<HTMLInputElement>(CONNECT_FLOW_TEXT.addressLabel), CARD);
    const form = mounted.container.querySelector<HTMLFormElement>(
      `form[aria-label="${CONNECT_FLOW_TEXT.expert}"]`,
    );
    if (form === null) throw new Error('no connect form');
    await submitForm(form);
    await settle();
    expect(mounted.container.querySelector('#oyl-instance-connected')).not.toBeNull();
    // Still there: the old codes are void, and no code has been typed back.
    expect(text()).toContain(CODES[0]);
  });
});

/** Choose how to recover, by the radio's own label, as a rider does. */
async function choose(label: string): Promise<void> {
  const radio = [...(mounted?.container.querySelectorAll('label') ?? [])]
    .find((each) => each.textContent?.trim() === label)
    ?.querySelector<HTMLInputElement>('input[type="radio"]');
  if (radio === undefined || radio === null) throw new Error(`no ${label} choice`);
  await act(async () => {
    radio.click();
    await Promise.resolve();
  });
  await settle();
}

/** Open the form, paste the card, choose the mail and type who to mail. */
async function byMail(who: string): Promise<void> {
  await openDisclosure(RECOVER_TEXT.summary);
  await typeIntoTextArea(fieldLabelled<HTMLTextAreaElement>(RECOVER_TEXT.cardLabel), CARD);
  await choose(RECOVER_TEXT.byMail);
  await typeInto(fieldLabelled<HTMLInputElement>(RECOVER_TEXT.whoLabel), who);
}

describe('signing in by email on a new device, on the Connect screen — #3908', () => {
  it('offers the mail only once chosen, asks for it by the name typed, then recovers with the mailed code', async () => {
    const scripted = scriptedInstance();
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    await openDisclosure(RECOVER_TEXT.summary);
    // A recovery code is the default: no name box, and nothing said about a mail.
    expect(() => fieldLabelled(RECOVER_TEXT.whoLabel)).toThrow();
    expect(text()).toContain(RECOVER_TEXT.nothingSent);
    await typeIntoTextArea(fieldLabelled<HTMLTextAreaElement>(RECOVER_TEXT.cardLabel), CARD);
    await choose(RECOVER_TEXT.byMail);
    expect(text()).toContain(RECOVER_TEXT.nothingSentByMail);
    await typeInto(fieldLabelled<HTMLInputElement>(RECOVER_TEXT.whoLabel), 'anna_r');
    await pressNamed(RECOVER_TEXT.ask);
    expect(scripted.calls).toContain(`requestSignInMail ${CARD} anna_r`);
    expect(saidUnder(RECOVER_TEXT.ask)).toContain(RECOVER_TEXT.asked);

    await typeInto(fieldLabelled<HTMLInputElement>(RECOVER_TEXT.mailedCodeLabel), 'wxyz-2345');
    await submitNamed(RECOVER_TEXT.button);
    expect(scripted.calls).toContain(`recover ${CARD} wxyz-2345 mailed`);
    // Read back: the screen shows what the instance holds now, signed in.
    expect(mounted.container.querySelector('#oyl-instance-connected')).not.toBeNull();
  });

  it('says the same after asking, whatever was typed: it never says whether an account exists', async () => {
    const said: (string | undefined)[] = [];
    for (const who of ['anna_r', 'nobody', 'nobody@example.org']) {
      const scripted = scriptedInstance();
      mounted = await mount(<InstanceView port={scripted.port} />);
      await settle();
      await byMail(who);
      await pressNamed(RECOVER_TEXT.ask);
      said.push(saidUnder(RECOVER_TEXT.ask));
      mounted.unmount();
      mounted = undefined;
    }
    // One sentence, word for word, for all three.
    expect(new Set(said).size).toBe(1);
    expect(said[0]).toContain(RECOVER_TEXT.asked);
  });

  it('says why no mail was asked for under its button, and a mailed code’s refusal under the other', async () => {
    const scripted = scriptedInstance({
      signInMailAnswer: { kind: 'refused', text: 'Asked too often.' },
      recoverAnswer: { kind: 'refused', text: 'That code has expired.' },
    });
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    await byMail('anna_r');
    await pressNamed(RECOVER_TEXT.ask);
    expect(saidUnder(RECOVER_TEXT.ask)).toContain('Asked too often.');
    expect(saidUnder(RECOVER_TEXT.ask)).not.toContain(RECOVER_TEXT.asked);
    await typeInto(fieldLabelled<HTMLInputElement>(RECOVER_TEXT.mailedCodeLabel), 'wxyz');
    await submitNamed(RECOVER_TEXT.button);
    expect(saidUnder(RECOVER_TEXT.button)).toContain('That code has expired.');
    expect(mounted.container.querySelector('#oyl-instance-connect')).not.toBeNull();
  });

  it('sends a recovery code as one again once the rider goes back to it', async () => {
    const scripted = scriptedInstance();
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    await byMail('anna_r');
    await choose(RECOVER_TEXT.withCode);
    await typeInto(fieldLabelled<HTMLInputElement>(RECOVER_TEXT.codeLabel), 'aaaa-bbbb');
    await submitNamed(RECOVER_TEXT.button);
    expect(scripted.calls).toContain(`recover ${CARD} aaaa-bbbb`);
    expect(scripted.calls.some((call) => call.endsWith(' mailed'))).toBe(false);
  });
});

describe('the recovery codes, hard to lose — #3742', () => {
  function out(overrides: Partial<CodesOut> = {}): CodesOut & {
    readonly copied: string[];
    readonly saved: [string, string][];
  } {
    const copied: string[] = [];
    const saved: [string, string][] = [];
    return {
      copied,
      saved,
      copy: (value) => {
        copied.push(value);
        return Promise.resolve();
      },
      save: (fileName, value) => {
        saved.push([fileName, value]);
        return Promise.resolve('downloads');
      },
      ...overrides,
    };
  }

  it('copies and saves every code, with the server named', async () => {
    const handed = out();
    mounted = await mount(
      <RecoveryCodesPanel
        codes={CODES}
        origin="https://ride.example"
        onDone={() => undefined}
        out={handed}
      />,
    );
    await pressNamed(RECOVERY_CODES_TEXT.copy);
    expect(handed.copied).toEqual([codesText(CODES, 'https://ride.example')]);
    for (const code of CODES) expect(handed.copied[0]).toContain(code);
    expect(handed.copied[0]).toContain('https://ride.example');
    expect(text()).toContain(RECOVERY_CODES_TEXT.copied);
    await pressNamed(RECOVERY_CODES_TEXT.save);
    expect(handed.saved).toEqual([
      [RECOVERY_CODES_TEXT.fileName, codesText(CODES, 'https://ride.example')],
    ]);
    expect(text()).toContain(RECOVERY_CODES_TEXT.saved);
  });

  it('says so when the device would not copy them', async () => {
    mounted = await mount(
      <RecoveryCodesPanel
        codes={CODES}
        onDone={() => undefined}
        out={out({ copy: () => Promise.reject(new Error('denied')) })}
      />,
    );
    await pressNamed(RECOVERY_CODES_TEXT.copy);
    expect(text()).toContain(RECOVERY_CODES_TEXT.notCopied);
    expect(text()).not.toContain(RECOVERY_CODES_TEXT.copied);
  });

  it('offers Share only where the platform can share, and shares the codes', async () => {
    mounted = await mount(
      <RecoveryCodesPanel codes={CODES} onDone={() => undefined} out={out()} />,
    );
    expect(text()).not.toContain(RECOVERY_CODES_TEXT.share);
    mounted.unmount();
    const share = vi.fn(() => Promise.resolve());
    mounted = await mount(
      <RecoveryCodesPanel codes={CODES} onDone={() => undefined} out={out({ share })} />,
    );
    await pressNamed(RECOVERY_CODES_TEXT.share);
    expect(share).toHaveBeenCalledWith(codesText(CODES, undefined));
  });

  it('is put away only once one code is typed back, in any case and spacing', async () => {
    const done = vi.fn();
    mounted = await mount(<RecoveryCodesPanel codes={CODES} onDone={done} out={out()} />);
    await submitNamed(RECOVERY_CODES_TEXT.done);
    expect(done).not.toHaveBeenCalled();
    expect(saidUnder(RECOVERY_CODES_TEXT.done)).toContain(RECOVERY_CODES_TEXT.typeBackWrong);
    const box = fieldLabelled<HTMLInputElement>(RECOVERY_CODES_TEXT.typeBackLabel);
    await typeInto(box, 'aaaa-bbbb-cccc');
    await submitNamed(RECOVERY_CODES_TEXT.done);
    expect(done).not.toHaveBeenCalled();
    await typeInto(box, 'EEEE FFFF gggg-hhhh');
    await submitNamed(RECOVERY_CODES_TEXT.done);
    expect(done).toHaveBeenCalledOnce();
  });

  it('asks the keyboard to learn nothing from a code box: no autocomplete, autocorrect or spellcheck (#3753)', async () => {
    const box = (label: string): HTMLInputElement => fieldLabelled<HTMLInputElement>(label);
    const quiet = (input: HTMLInputElement): Record<string, string | null> => ({
      autocomplete: input.getAttribute('autocomplete'),
      autocorrect: input.getAttribute('autocorrect'),
      autocapitalize: input.getAttribute('autocapitalize'),
      spellcheck: input.getAttribute('spellcheck'),
    });
    const off = {
      autocomplete: 'off',
      autocorrect: 'off',
      autocapitalize: 'off',
      spellcheck: 'false',
    };
    mounted = await mount(
      <RecoveryCodesPanel codes={CODES} onDone={() => undefined} out={out()} />,
    );
    expect(quiet(box(RECOVERY_CODES_TEXT.typeBackLabel))).toEqual(off);
    mounted.unmount();

    mounted = await mount(<InstanceView port={scriptedInstance().port} />);
    await settle();
    await openDisclosure(RECOVER_TEXT.summary);
    expect(quiet(box(RECOVER_TEXT.codeLabel))).toEqual(off);
    mounted.unmount();

    const established: RecoveryAddress = {
      address: 'old@example.org',
      confirmedAt: 1_780_000_000,
      heldUntil: null,
      boundByKey: null,
    };
    mounted = await mount(
      <InstanceView port={scriptedInstance({ connected: true, addresses: [established] }).port} />,
    );
    await settle();
    expect(quiet(box(RECOVERY_ADDRESSES_TEXT.stepUpLabel('old@example.org')))).toEqual(off);
  });

  it('says plainly what uninstalling costs', async () => {
    mounted = await mount(
      <RecoveryCodesPanel codes={CODES} onDone={() => undefined} out={out()} />,
    );
    expect(text()).toContain(LOSING_THE_KEY_TEXT);
  });
});

describe('Copy, marked sensitive inside a shell — #3788', () => {
  const ORIGIN = 'https://ride.example';

  /** `navigator.clipboard`, scripted: jsdom has none. */
  function browserClipboard(): ReturnType<typeof vi.fn<(text: string) => Promise<void>>> {
    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    return writeText;
  }

  afterEach(() => {
    Reflect.deleteProperty(globalThis.navigator, 'clipboard');
  });

  /** The shell's module: the real `copySensitive` over a scripted plugin. */
  function shellModule(copy: SensitiveClipboardPlugin['copy'] = () => Promise.resolve()): {
    readonly module: ShellClipboardModule;
    readonly copied: unknown[];
    readonly loads: () => number;
  } {
    const copied: unknown[] = [];
    let loads = 0;
    return {
      copied,
      loads: () => loads,
      module: {
        capacitorSensitiveClipboardPlugin: () => {
          loads += 1;
          return {
            copy: async (options) => {
              copied.push(options);
              return copy(options);
            },
          };
        },
        copySensitive,
      },
    };
  }

  const shell = (platform: string) => ({
    isNativePlatform: () => true,
    getPlatform: () => platform,
  });

  it.each(['android', 'ios'])(
    'in the %s shell, copies through the SensitiveClipboard plugin, the same text, and never through navigator.clipboard',
    async (platform) => {
      const writeText = browserClipboard();
      const { module, copied } = shellModule();
      mounted = await mount(
        <RecoveryCodesPanel
          codes={CODES}
          origin={ORIGIN}
          onDone={() => undefined}
          out={browserCodesOut(shell(platform), () => Promise.resolve(module))}
        />,
      );
      await pressNamed(RECOVERY_CODES_TEXT.copy);
      expect(copied).toStrictEqual([{ text: codesText(CODES, ORIGIN) }]);
      expect(writeText).not.toHaveBeenCalled();
      // Only iOS's copy clears itself, so only iOS says so (#3788). The iOS
      // sentence begins with the plain one, so each is told apart by the other's absence.
      if (platform === 'ios') {
        expect(text()).toContain(RECOVERY_CODES_TEXT.copiedExpiring);
      } else {
        expect(text()).toContain(RECOVERY_CODES_TEXT.copied);
        expect(text()).not.toContain(RECOVERY_CODES_TEXT.copiedExpiring);
      }
    },
  );

  it('in a browser, copies through navigator.clipboard, the same text, and loads nothing of the shell', async () => {
    const writeText = browserClipboard();
    const load = vi.fn(() => Promise.resolve(shellModule().module));
    mounted = await mount(
      <RecoveryCodesPanel
        codes={CODES}
        origin={ORIGIN}
        onDone={() => undefined}
        out={browserCodesOut(undefined, load)}
      />,
    );
    await pressNamed(RECOVERY_CODES_TEXT.copy);
    expect(writeText).toHaveBeenCalledExactlyOnceWith(codesText(CODES, ORIGIN));
    expect(load).not.toHaveBeenCalled();
    expect(text()).toContain(RECOVERY_CODES_TEXT.copied);
    expect(text()).not.toContain(RECOVERY_CODES_TEXT.copiedExpiring);
  });

  it('treats a native shell naming neither platform as a browser', async () => {
    const writeText = browserClipboard();
    const load = vi.fn(() => Promise.resolve(shellModule().module));
    await browserCodesOut(shell('electron'), load).copy('codes');
    expect(writeText).toHaveBeenCalledExactlyOnceWith('codes');
    expect(load).not.toHaveBeenCalled();
  });

  it('says it did not copy when the plugin fails, and does not fall back to an unmarked copy', async () => {
    const writeText = browserClipboard();
    const { module, copied } = shellModule(() => Promise.reject(new Error('not implemented')));
    mounted = await mount(
      <RecoveryCodesPanel
        codes={CODES}
        onDone={() => undefined}
        out={browserCodesOut(shell('android'), () => Promise.resolve(module))}
      />,
    );
    await pressNamed(RECOVERY_CODES_TEXT.copy);
    expect(copied).toHaveLength(1);
    expect(writeText).not.toHaveBeenCalled();
    expect(text()).toContain(RECOVERY_CODES_TEXT.notCopied);
  });
});

describe('the one-device nudge — #3742', () => {
  it('is shown to a rider with one device and no address, and stays set aside once hidden', async () => {
    const scripted = scriptedInstance({ connected: true, devices: ONE_DEVICE });
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    expect(text()).toContain(RECOVERY_NUDGE_TEXT.lead);
    await pressNamed(RECOVERY_NUDGE_TEXT.dismiss);
    expect(scripted.calls).toContain('dismissRecoveryNudge');
    expect(text()).not.toContain(RECOVERY_NUDGE_TEXT.lead);
    // A reload of the screen reads the dismissal back from the port.
    mounted.unmount();
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    expect(text()).not.toContain(RECOVERY_NUDGE_TEXT.lead);
  });

  it('is not shown with a second device, nor with an address', async () => {
    mounted = await mount(<InstanceView port={scriptedInstance({ connected: true }).port} />);
    await settle();
    expect(text()).not.toContain(RECOVERY_NUDGE_TEXT.lead);
    mounted.unmount();
    const address: RecoveryAddress = {
      address: 'anna@example.org',
      confirmedAt: 1_789_000_000,
      heldUntil: null,
      boundByKey: null,
    };
    mounted = await mount(
      <InstanceView
        port={scriptedInstance({ connected: true, devices: ONE_DEVICE, addresses: [address] }).port}
      />,
    );
    await settle();
    expect(text()).not.toContain(RECOVERY_NUDGE_TEXT.lead);
  });

  it('is still shown beside an address in its first week, which recovers nothing yet (#3753)', async () => {
    const held: RecoveryAddress = {
      address: 'anna@example.org',
      confirmedAt: 1_790_000_000,
      heldUntil: 1_790_604_800,
      boundByKey: 'a1'.repeat(32),
    };
    mounted = await mount(
      <InstanceView
        port={scriptedInstance({ connected: true, devices: ONE_DEVICE, addresses: [held] }).port}
      />,
    );
    await settle();
    expect(text()).toContain(RECOVERY_NUDGE_TEXT.lead);
  });

  it('counts a revoked key as gone', async () => {
    const revoked: InstanceDevice = {
      publicKey: 'b2'.repeat(32),
      addedAt: 1_789_000_000,
      lastUsedAt: null,
      revokedAt: 1_789_500_000,
      thisDevice: false,
    };
    mounted = await mount(
      <InstanceView
        port={scriptedInstance({ connected: true, devices: [...ONE_DEVICE, revoked] }).port}
      />,
    );
    await settle();
    expect(text()).toContain(RECOVERY_NUDGE_TEXT.lead);
  });
});

describe('recovery addresses — #3742', () => {
  it('adds an address with the mailed code, and shows it as the instance lists it', async () => {
    const scripted = scriptedInstance({ connected: true });
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    expect(text()).toContain(LOSING_THE_KEY_TEXT);
    expect(text()).toContain(RECOVERY_ADDRESSES_TEXT.none);
    await openDisclosure(RECOVERY_ADDRESSES_TEXT.add);
    // #3509 (ADR 0105 D-2.6): said where an address is added.
    expect(text()).toContain(RECOVERY_ADDRESSES_TEXT.mailboxSignsIn);
    await typeInto(
      fieldLabelled<HTMLInputElement>(RECOVERY_ADDRESSES_TEXT.addressLabel),
      'anna@example.org',
    );
    await submitNamed(RECOVERY_ADDRESSES_TEXT.send);
    expect(scripted.calls).toContain('addRecoveryAddress anna@example.org');
    // Nothing is listed until the code is typed.
    expect(text()).not.toContain('anna@example.org recovers nothing until');
    await typeInto(
      fieldLabelled<HTMLInputElement>(RECOVERY_ADDRESSES_TEXT.codeLabel),
      'wrong-code',
    );
    await submitNamed(RECOVERY_ADDRESSES_TEXT.confirm);
    expect(text()).toContain('not the mailed code');
    await typeInto(
      fieldLabelled<HTMLInputElement>(RECOVERY_ADDRESSES_TEXT.codeLabel),
      SCRIPTED_MAILED_CODE,
    );
    await submitNamed(RECOVERY_ADDRESSES_TEXT.confirm);
    // Read back through the device list: held for its first week.
    expect(text()).toContain('anna@example.org recovers nothing until');
    expect(text()).toContain(RECOVERY_ADDRESSES_TEXT.confirmed);
    expect(scripted.calls.filter((call) => call === 'devices').length).toBeGreaterThan(1);
  });

  it('clears an address in its first week with no code, and an established one only with one', async () => {
    const held: RecoveryAddress = {
      address: 'new@example.org',
      confirmedAt: 1_790_000_000,
      heldUntil: 1_790_604_800,
      boundByKey: 'a1'.repeat(32),
    };
    const established: RecoveryAddress = {
      address: 'old@example.org',
      confirmedAt: 1_780_000_000,
      heldUntil: null,
      boundByKey: 'a1'.repeat(32),
    };
    const scripted = scriptedInstance({ connected: true, addresses: [held, established] });
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    expect(text()).toContain(RECOVERY_ADDRESSES_TEXT.recovers('old@example.org'));
    // Only the established one asks for a code.
    expect(() => fieldLabelled(RECOVERY_ADDRESSES_TEXT.stepUpLabel('new@example.org'))).toThrow();
    await submitNamed(RECOVERY_ADDRESSES_TEXT.clear('new@example.org'));
    expect(scripted.calls).toContain('clearRecoveryAddress new@example.org ');
    expect(text()).not.toContain('new@example.org');
    expect(text()).toContain(RECOVERY_ADDRESSES_TEXT.cleared);

    await submitNamed(RECOVERY_ADDRESSES_TEXT.clear('old@example.org'));
    expect(saidUnder(RECOVERY_ADDRESSES_TEXT.clear('old@example.org'))).toContain(
      'step-up required',
    );
    await typeInto(
      fieldLabelled<HTMLInputElement>(RECOVERY_ADDRESSES_TEXT.stepUpLabel('old@example.org')),
      CODES[0] ?? '',
    );
    await submitNamed(RECOVERY_ADDRESSES_TEXT.clear('old@example.org'));
    expect(scripted.calls).toContain(`clearRecoveryAddress old@example.org ${CODES[0] ?? ''}`);
    expect(text()).toContain(RECOVERY_ADDRESSES_TEXT.none);
  });

  it('says what is true of a first-week address another device gave: only it clears it, or revoking it does (#3753)', async () => {
    const other: InstanceDevice = {
      publicKey: 'b2'.repeat(32),
      addedAt: 1_789_000_000,
      lastUsedAt: null,
      revokedAt: null,
      thisDevice: false,
    };
    const elsewhere: RecoveryAddress = {
      address: 'theirs@example.org',
      confirmedAt: 1_790_000_000,
      heldUntil: 1_790_604_800,
      boundByKey: other.publicKey,
    };
    const unknown: RecoveryAddress = {
      address: 'older@example.org',
      confirmedAt: 1_790_000_000,
      heldUntil: 1_790_604_800,
      boundByKey: null,
    };
    const scripted = scriptedInstance({
      connected: true,
      devices: [...ONE_DEVICE, other],
      addresses: [elsewhere, unknown],
    });
    mounted = await mount(<InstanceView port={scripted.port} />);
    await settle();
    expect(text()).toContain(RECOVERY_ADDRESSES_TEXT.givenElsewhere);
    expect(text()).toContain(RECOVERY_ADDRESSES_TEXT.givenUnknown);
    // No press this device cannot make: neither row offers a clear, and nothing says "past its first week".
    expect(() => buttonNamed(RECOVERY_ADDRESSES_TEXT.clear('theirs@example.org'))).toThrow();
    expect(() => buttonNamed(RECOVERY_ADDRESSES_TEXT.clear('older@example.org'))).toThrow();
    expect(text()).not.toContain('past its first week');
    expect(scripted.calls.some((call) => call.startsWith('clearRecoveryAddress'))).toBe(false);
  });

  it('is drawn only for a device signed in', async () => {
    mounted = await mount(<InstanceView port={scriptedInstance().port} />);
    await settle();
    expect(text()).not.toContain(RECOVERY_ADDRESSES_TEXT.heading);
  });
});

describe('the recovery codes’ file, in an app — #5068', () => {
  it('says that it could not be checked, when the system does not answer for it', async () => {
    const app = scriptedAppFiles(() => 'unchecked');
    mounted = await mount(
      <RecoveryCodesPanel
        codes={CODES}
        onDone={() => undefined}
        out={browserCodesOut(appShell(), undefined, app.saver.save)}
      />,
    );
    await pressNamed(RECOVERY_CODES_TEXT.save);
    await settle();
    await settle();
    expect(text()).toContain('this app could not check that all of it is there');
    expect(text()).not.toContain(RECOVERY_CODES_TEXT.saved);
    expect(text()).not.toContain(RECOVERY_CODES_TEXT.notSaved);
  });

  it.each(['choose', 'leave', 'fail', 'damage'] as const)(
    'is called saved only when it was: %s',
    async (how) => {
      const app = scriptedAppFiles(() => how);
      mounted = await mount(
        <RecoveryCodesPanel
          codes={CODES}
          origin="https://ride.example"
          onDone={() => undefined}
          out={browserCodesOut(appShell(), undefined, app.saver.save)}
        />,
      );
      await pressNamed(RECOVERY_CODES_TEXT.save);
      await settle();
      await settle();
      const saved = how === 'choose';
      expect(text()).toContain(saved ? RECOVERY_CODES_TEXT.saved : RECOVERY_CODES_TEXT.notSaved);
      expect(text()).not.toContain(
        saved ? RECOVERY_CODES_TEXT.notSaved : RECOVERY_CODES_TEXT.saved,
      );
      expect(
        app.saved.map((each) => [each.name, new TextDecoder().decode(each.bytes)]),
      ).toStrictEqual(
        saved ? [[RECOVERY_CODES_TEXT.fileName, codesText(CODES, 'https://ride.example')]] : [],
      );
    },
  );
});
