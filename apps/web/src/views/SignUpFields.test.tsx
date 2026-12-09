// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The sign-up an instance that takes usernames asks for (#3509, ADR 0105
 * D-2.2, D-2.6, D-7), on the Connect screen's step for a card, over the
 * scripted port: what is asked, what is sent, and that nothing is asked of an
 * instance that takes no usernames. `ConnectFlow.a11y.test.tsx` audits the fields.
 */

import { afterEach, describe, expect, it } from 'vitest';

import type { SignUpDetails } from '../instance/instance-port';
import { SCRIPTED_FINGERPRINT, scriptedInstance } from '../instance/testing';
import { fieldLabelled, pasteCode, pressNamed, typeName } from '../testing/connect-flow';
import { CONSUMER_HEALTH_DATA_URL } from '../privacy/policy';
import { mount, queryAll, settle, typeInto, type Mounted } from '../testing/mount';
import { InstanceView } from './InstanceView';
import { SIGN_UP_TEXT } from './SignUpFields';

const ORIGIN = 'https://ride.example';
const CARD = `oyl-instance:${ORIGIN}#${SCRIPTED_FINGERPRINT}`;

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

function text(): string {
  return (mounted?.container.textContent ?? '').replace(/\s+/g, ' ');
}

/** The scripted port, with every connect's sign-up kept to read back. */
function port(signUpAsks: 'off' | 'on' | 'required') {
  const scripted = scriptedInstance({ signUpAsks });
  const sent: (Partial<SignUpDetails> | undefined)[] = [];
  return {
    sent,
    port: {
      ...scripted.port,
      connect: (address: string, name: string, card?: string, signUp?: Partial<SignUpDetails>) => {
        sent.push(signUp);
        return scripted.port.connect(address, name, card, signUp);
      },
    },
  };
}

async function tick(label: string): Promise<void> {
  const box = queryAll<HTMLLabelElement>(document.body, 'label').find((each) =>
    each.textContent?.includes(label),
  );
  const input = box?.querySelector('input');
  if (input == null) throw new Error(`no box ${label}`);
  input.click();
  await settle();
}

describe('the sign-up on the Connect screen — #3509', () => {
  it('asks the hosted sign-up for a username, an address, 18+ and the consent, and sends them', async () => {
    const held = port('required');
    mounted = await mount(<InstanceView port={held.port} />);
    await settle();
    await pasteCode(CARD);
    await settle();
    // Nothing is asked of the server until Connect is pressed.
    expect(text()).not.toContain(SIGN_UP_TEXT.heading);
    await pressNamed('Connect');
    expect(held.sent).toEqual([]);
    expect(text()).toContain(SIGN_UP_TEXT.askedFirst);
    expect(text()).toContain(SIGN_UP_TEXT.heading);
    // D-2.6, where the address is given.
    expect(text()).toContain(SIGN_UP_TEXT.mailboxSignsIn);
    expect(text()).toContain(SIGN_UP_TEXT.consentHint);
    // #3515: the Consumer Health Data page is one press from the consent.
    const pageLinks = queryAll<HTMLAnchorElement>(document.body, 'a[href]').filter(
      (link) => link.textContent === SIGN_UP_TEXT.consentPageLink,
    );
    expect(pageLinks.map((link) => link.href)).toEqual([CONSUMER_HEALTH_DATA_URL]);
    await typeName('Anna');
    await typeInto(fieldLabelled<HTMLInputElement>(SIGN_UP_TEXT.usernameLabel), 'anna');
    await typeInto(fieldLabelled<HTMLInputElement>(SIGN_UP_TEXT.emailLabel), 'anna@example.org');
    await tick(SIGN_UP_TEXT.adultLabel);
    await tick(SIGN_UP_TEXT.consentLabel);
    await pressNamed('Connect');
    expect(held.sent).toEqual([
      {
        username: 'anna',
        recoveryEmail: 'anna@example.org',
        confirmsAdult: true,
        consentsToHealthData: true,
      },
    ]);
  });

  it('leaves both boxes unticked until the rider ticks them', async () => {
    const held = port('required');
    mounted = await mount(<InstanceView port={held.port} />);
    await settle();
    await pasteCode(CARD);
    await settle();
    await pressNamed('Connect');
    const boxes = queryAll<HTMLInputElement>(document.body, 'input[type="checkbox"]');
    expect(boxes).toHaveLength(2);
    expect(boxes.every((box) => !box.checked)).toBe(true);
  });

  it('asks an instance with usernames on for a username alone, and sends nothing else', async () => {
    const held = port('on');
    mounted = await mount(<InstanceView port={held.port} />);
    await settle();
    await pasteCode(CARD);
    await settle();
    await pressNamed('Connect');
    expect(text()).toContain(SIGN_UP_TEXT.usernameOptional);
    expect(text()).not.toContain(SIGN_UP_TEXT.emailLabel);
    await typeInto(fieldLabelled<HTMLInputElement>(SIGN_UP_TEXT.usernameLabel), 'anna');
    await pressNamed('Connect');
    expect(held.sent).toEqual([{ username: 'anna' }]);
  });

  it('asks an instance that takes no usernames for nothing, and sends nothing', async () => {
    const held = port('off');
    mounted = await mount(<InstanceView port={held.port} />);
    await settle();
    await pasteCode(CARD);
    await settle();
    await pressNamed('Connect');
    // Asked, and connected at once: no field shown, nothing extra sent.
    expect(text()).not.toContain(SIGN_UP_TEXT.heading);
    expect(held.sent).toEqual([{}]);
  });
});
