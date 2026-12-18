// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The Instance screen's recovery (#3742), in the accessibility gate: *Recover
 * my account* opened and refused, the codes panel, the one-device nudge and
 * the recovery addresses — each state the route walk in `routes.a11y.test.tsx`
 * does not reach, because its fixtures never open the disclosure, never show
 * codes and hold two devices.
 *
 * Named `*.a11y.test.tsx` because **the filename is the gate**
 * (docs/agents/accessibility.md §4e). It mounts the whole `AppShell` on the
 * Instance route, as `ConnectFlow.a11y.test.tsx` does: half the audit's rules
 * are about the page a panel lands in.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { auditAccessibility, formatViolations } from '../a11y/audit';
import { sectionLineFaults, sectionProse } from '../a11y/section-lines';
import type { InstanceDevice, RecoveryAddress } from '../instance/instance-port';
import { SCRIPTED_FINGERPRINT, scriptedInstance } from '../instance/testing';
import { AppShell } from '../shell/AppShell';
import type { CapabilityProbe } from '../support/bluetooth-support';
import { buttonNamed, fieldLabelled } from '../testing/connect-flow';
import {
  mount,
  queryAll,
  settle,
  submitForm,
  typeInto,
  typeIntoTextArea,
  type Mounted,
} from '../testing/mount';
import { RECOVER_TEXT } from './RecoverAccount';
import { RECOVERY_ADDRESSES_TEXT, RECOVERY_NUDGE_TEXT } from './RecoveryAddresses';
import { RECOVERY_CODES_TEXT } from './RecoveryCodes';

const NO_BLUETOOTH: CapabilityProbe = { bluetooth: undefined, secureContext: true };
const CARD = `oyl-instance:https://ride.example#${SCRIPTED_FINGERPRINT}`;
const CODES = Array.from({ length: 10 }, (_, index) => `code-${String(index)}-abcd`);
const THEME = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'design', 'theme.css'),
  'utf8',
);

const ONE_DEVICE: readonly InstanceDevice[] = [
  {
    publicKey: 'a1'.repeat(32),
    addedAt: 1_789_000_000,
    lastUsedAt: null,
    revokedAt: null,
    thisDevice: true,
  },
];

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  globalThis.location.hash = '';
});

async function open(scripted: ReturnType<typeof scriptedInstance>): Promise<void> {
  mounted?.unmount();
  globalThis.location.hash = '#/settings/instance';
  mounted = await mount(<AppShell capabilities={NO_BLUETOOTH} instance={scripted.port} />);
  await settle();
}

/** #1013: every section of the screen as drawn keeps at most one short line. */
function expectShortLines(where: string): void {
  const main = document.querySelector('main');
  expect(main, where).not.toBeNull();
  expect(sectionProse(main!).flatMap(sectionLineFaults), where).toStrictEqual([]);
}

async function openDisclosure(summary: string): Promise<void> {
  const found = queryAll<HTMLElement>(document.body, 'summary').find(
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

/**
 * The audit, and every control in `root` declaring its target size: a button
 * its `oyl-button`, a box its `oyl-input` (or the card box's own class), a
 * summary its `oyl-details`, and a checkbox the 24 px rule in `theme.css`.
 */
function expectClean(where: string, root: ParentNode = document.body): void {
  const violations = auditAccessibility(document);
  expect(violations.length === 0 ? '' : `${where}\n${formatViolations(violations)}`).toBe('');
  const controls = queryAll<HTMLElement>(
    root,
    '.oyl-recover button, .oyl-recover input, .oyl-recover textarea, .oyl-recover summary, ' +
      'section[aria-labelledby="oyl-instance-recovery"] :is(button, input), ' +
      '.oyl-recovery-addresses :is(button, input, summary)',
  );
  expect(controls.length, where).toBeGreaterThan(0);
  for (const control of controls) {
    const declared =
      control.tagName === 'BUTTON'
        ? control.classList.contains('oyl-button')
        : control.tagName === 'SUMMARY'
          ? control.parentElement?.classList.contains('oyl-details') === true
          : control.tagName === 'TEXTAREA'
            ? control.classList.contains('oyl-instance__card-box')
            : control.getAttribute('type') === 'checkbox' ||
                control.getAttribute('type') === 'radio'
              ? control.closest('.oyl-recover') !== null &&
                THEME.includes(`.oyl-recover input[type='${control.getAttribute('type') ?? ''}']`)
              : control.classList.contains('oyl-input');
    expect(declared, `${where}: ${control.outerHTML}`).toBe(true);
  }
}

describe('recovery on the Instance screen, in each of its states (#3742)', () => {
  it('passes the audit with Recover my account opened, and with its refusal', async () => {
    await open(
      scriptedInstance({
        recoverAnswer: { kind: 'refused', text: 'That recovery code has been used already.' },
      }),
    );
    await openDisclosure(RECOVER_TEXT.summary);
    expectClean('recover opened');
    await typeIntoTextArea(fieldLabelled<HTMLTextAreaElement>(RECOVER_TEXT.cardLabel), CARD);
    await typeInto(fieldLabelled<HTMLInputElement>(RECOVER_TEXT.codeLabel), 'aaaa-bbbb');
    await submitNamed(RECOVER_TEXT.button);
    expect(document.body.textContent).toContain('That recovery code has been used already.');
    expectClean('recover refused');
  });

  it.each([
    ['asked', undefined],
    ['refused', { kind: 'refused', text: 'Asked too often.' } as const],
  ])(
    'passes the audit signing in by email: the mail %s, then a mailed code refused (#3908)',
    async (what, signInMailAnswer) => {
      await open(
        scriptedInstance({
          ...(signInMailAnswer === undefined ? {} : { signInMailAnswer }),
          recoverAnswer: { kind: 'refused', text: 'That code has expired.' },
        }),
      );
      await openDisclosure(RECOVER_TEXT.summary);
      await typeIntoTextArea(fieldLabelled<HTMLTextAreaElement>(RECOVER_TEXT.cardLabel), CARD);
      const byMail = [...document.querySelectorAll('.oyl-recover label')]
        .find((each) => each.textContent?.trim() === RECOVER_TEXT.byMail)
        ?.querySelector<HTMLInputElement>('input[type="radio"]');
      await act(async () => {
        byMail?.click();
        await Promise.resolve();
      });
      await settle();
      expectClean(`by mail chosen (${what})`);
      await typeInto(fieldLabelled<HTMLInputElement>(RECOVER_TEXT.whoLabel), 'anna_r');
      await act(async () => {
        buttonNamed(RECOVER_TEXT.ask).click();
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        });
      });
      await settle();
      expect(document.body.textContent).toContain(
        signInMailAnswer === undefined ? RECOVER_TEXT.asked : 'Asked too often.',
      );
      expectClean(`mail ${what}`);
      await typeInto(fieldLabelled<HTMLInputElement>(RECOVER_TEXT.mailedCodeLabel), 'wxyz');
      await submitNamed(RECOVER_TEXT.button);
      expect(document.body.textContent).toContain('That code has expired.');
      expectClean(`mailed code refused (${what})`);
    },
  );

  it('passes the audit with the new codes shown on the Connect screen after a failed sign-in', async () => {
    await open(
      scriptedInstance({
        recoverAnswer: { kind: 'refused', text: 'Not signed in afterwards.', recoveryCodes: CODES },
      }),
    );
    await openDisclosure(RECOVER_TEXT.summary);
    await typeIntoTextArea(fieldLabelled<HTMLTextAreaElement>(RECOVER_TEXT.cardLabel), CARD);
    await typeInto(fieldLabelled<HTMLInputElement>(RECOVER_TEXT.codeLabel), 'aaaa-bbbb');
    await submitNamed(RECOVER_TEXT.button);
    expect(document.querySelector('#oyl-instance-recovery')).not.toBeNull();
    expectClean('codes, not connected');
  });

  it('passes the audit with the codes shown once signed in, and a code typed back wrong', async () => {
    await open(scriptedInstance({ recoverAnswer: { kind: 'connected', recoveryCodes: CODES } }));
    await openDisclosure(RECOVER_TEXT.summary);
    await typeIntoTextArea(fieldLabelled<HTMLTextAreaElement>(RECOVER_TEXT.cardLabel), CARD);
    await typeInto(fieldLabelled<HTMLInputElement>(RECOVER_TEXT.codeLabel), 'aaaa-bbbb');
    await submitNamed(RECOVER_TEXT.button);
    expect(document.querySelector('#oyl-instance-connected')).not.toBeNull();
    expectClean('codes, connected');
    expectShortLines('codes, connected');
    await submitNamed(RECOVERY_CODES_TEXT.done);
    expect(document.body.textContent).toContain(RECOVERY_CODES_TEXT.typeBackWrong);
    expectClean('codes, typed back wrong');
  });

  it('passes the audit with the one-device nudge and an address awaiting its code', async () => {
    await open(scriptedInstance({ connected: true, devices: ONE_DEVICE }));
    expect(document.body.textContent).toContain(RECOVERY_NUDGE_TEXT.lead);
    expectClean('nudge');
    expectShortLines('nudge');
    await openDisclosure(RECOVERY_ADDRESSES_TEXT.add);
    await typeInto(
      fieldLabelled<HTMLInputElement>(RECOVERY_ADDRESSES_TEXT.addressLabel),
      'anna@example.org',
    );
    await submitNamed(RECOVERY_ADDRESSES_TEXT.send);
    await submitNamed(RECOVERY_ADDRESSES_TEXT.confirm);
    expectClean('address awaiting its code, refused');
  });

  it('passes the audit with an address in its first week and one established', async () => {
    const addresses: RecoveryAddress[] = [
      {
        address: 'new@example.org',
        confirmedAt: 1_790_000_000,
        heldUntil: 1_790_604_800,
        boundByKey: null,
      },
      { address: 'old@example.org', confirmedAt: 1_780_000_000, heldUntil: null, boundByKey: null },
    ];
    await open(scriptedInstance({ connected: true, addresses }));
    expectClean('two addresses');
    expectShortLines('two addresses');
    await submitNamed(RECOVERY_ADDRESSES_TEXT.clear('old@example.org'));
    expectClean('established address refused without a code');
  });
});
