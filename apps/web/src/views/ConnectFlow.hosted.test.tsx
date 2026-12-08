// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **The project's hosted instance as one named choice on the Instance
 * screen** — #3510, ADR 0105 D-1.2, D-2.5 and D-7; Q8, answered on
 * 2026-12-08: a named choice, never pre-selected.
 *
 * - Shown only when this build carries the card, beside the rider's own
 *   server, with who runs it, that the project can read what is synced, and
 *   the policy.
 * - **Nothing is sent while it is unchosen**, nor when it is chosen: a real
 *   port's every way out (its `send` and the page's `fetch`) is watched, as
 *   `privacy/no-network.test.ts` watches the app's — the first request goes
 *   only on the rider's press of *Connect*, and only to the hosted origin.
 * - The Instance screen's key section offers the card this app carries when
 *   the device's pin is not it, and a different card still asks.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { HOSTED_CHOICE_TEXT, HOSTED_KEY_TEXT, hostedChoiceOf } from '../instance/hosted-card';
import { INSTANCE_KEY_TEXT } from '../instance/instance-pin';
import { createInstancePort } from '../instance/instance-port';
import type { InstanceSend } from '../instance/instance-transport';
import {
  LOADED_FROM_A_WEBSITE,
  LOADED_LOCALLY,
  SCRIPTED_FINGERPRINT,
  SCRIPTED_NEW_FINGERPRINT,
  scriptedInstance,
} from '../instance/testing';
import { PRIVACY_POLICY_URL } from '../privacy/policy';
import { buttonNamed, fieldLabelled, pressNamed } from '../testing/connect-flow';
import { mount, settle, type Mounted } from '../testing/mount';
import { CONNECT_FLOW_TEXT, NOTHING_SENT_UNTIL_CONNECT } from './ConnectFlow';
import { InstanceView } from './InstanceView';

const HOSTED_ORIGIN = 'https://hosted.example';
const CARD = `oyl-instance:${HOSTED_ORIGIN}#${SCRIPTED_FINGERPRINT}`;
const HOSTED = hostedChoiceOf(CARD);

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

function text(): string {
  return (mounted?.container.textContent ?? '').replace(/\s+/g, ' ');
}

function hasButton(name: string): boolean {
  return [...document.body.querySelectorAll('button')].some((each) => each.textContent === name);
}

/** A real port on a device with no instance, whose every request is recorded and none answered. */
function watchedPort(loadedFrom = LOADED_LOCALLY) {
  const sent: string[] = [];
  const send: InstanceSend = (url) => {
    sent.push(url);
    return Promise.reject(new Error('no network in this test'));
  };
  const fetched: unknown[] = [];
  vi.stubGlobal('fetch', (input: unknown) => {
    fetched.push(input);
    return Promise.reject(new Error('no network in this test'));
  });
  const map = new Map<string, string>();
  const port = createInstancePort({
    storage: {
      getItem: (key) => map.get(key) ?? null,
      setItem: (key, value) => void map.set(key, value),
      removeItem: (key) => void map.delete(key),
    },
    loadedFrom,
    signingKey: () => Promise.reject(new Error('nothing is signed before Connect')),
    ensureLocalAthlete: () => Promise.resolve(),
    send,
    hostedCard: CARD,
  });
  return { port, sent, fetched };
}

describe('the hosted instance as a named choice — #3510, ADR 0105 D-1.2, D-7', () => {
  it('names it beside the rider’s own server, with who runs it and the policy, selecting nothing', async () => {
    const { port } = watchedPort();
    mounted = await mount(<InstanceView port={port} />);
    await settle();
    expect(text()).toContain(HOSTED_CHOICE_TEXT.heading);
    expect(text()).toContain(HOSTED_CHOICE_TEXT.runBy('hosted.example'));
    const policy = [...mounted.container.querySelectorAll('a')].find(
      (link) => link.textContent === HOSTED_CHOICE_TEXT.policyLink,
    );
    expect(policy?.getAttribute('href')).toBe(PRIVACY_POLICY_URL);
    expect(buttonNamed(HOSTED_CHOICE_TEXT.choice)).toBeDefined();
    // Beside the rider's own: the scan or paste of their server's code is still the lead.
    expect(text()).toContain(CONNECT_FLOW_TEXT.lead);
    // Never pre-selected: no step of it is open, and no Connect is offered for it.
    expect(text()).not.toContain(HOSTED_CHOICE_TEXT.stepHeading);
  });

  it('sends nothing while it is unchosen, nor when chosen, and only to it on Connect', async () => {
    const { port, sent, fetched } = watchedPort();
    mounted = await mount(<InstanceView port={port} />);
    await settle();
    expect(sent).toEqual([]);
    expect(fetched).toEqual([]);

    await pressNamed(HOSTED_CHOICE_TEXT.choice);
    expect(text()).toContain(HOSTED_CHOICE_TEXT.stepHeading);
    expect(text()).toContain(NOTHING_SENT_UNTIL_CONNECT);
    expect(fieldLabelled<HTMLInputElement>(CONNECT_FLOW_TEXT.addressLabel).value).toBe(
      HOSTED_ORIGIN,
    );
    expect(sent).toEqual([]);
    expect(fetched).toEqual([]);

    await pressNamed('Connect');
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((url) => new URL(url).origin === HOSTED_ORIGIN)).toBe(true);
    // Every request went through the port's one way out, never the page's own fetch.
    expect(fetched).toEqual([]);
  });

  it('connects with the compiled card, as a scanned card connects', async () => {
    const scripted = scriptedInstance();
    const pressed: unknown[] = [];
    mounted = await mount(
      <InstanceView
        port={{
          ...scripted.port,
          hostedChoice: () => HOSTED,
          connect: (address, name, card) => {
            pressed.push([address, name, card]);
            return scripted.port.connect(address, name, card);
          },
        }}
      />,
    );
    await settle();
    await pressNamed(HOSTED_CHOICE_TEXT.choice);
    expect(pressed).toEqual([]);
    await pressNamed('Connect');
    expect(pressed).toEqual([[HOSTED_ORIGIN, '', CARD]]);
    expect(text()).toContain('Connected');
  });

  it('is not offered by a build that carries no card, nor by a copy loaded from a website', async () => {
    mounted = await mount(<InstanceView port={scriptedInstance().port} />);
    await settle();
    expect(text()).not.toContain(HOSTED_CHOICE_TEXT.heading);
    mounted.unmount();

    const { port, sent } = watchedPort(LOADED_FROM_A_WEBSITE);
    mounted = await mount(<InstanceView port={port} />);
    await settle();
    expect(text()).not.toContain(HOSTED_CHOICE_TEXT.heading);
    expect(hasButton(HOSTED_CHOICE_TEXT.choice)).toBe(false);
    expect(sent).toEqual([]);
  });
});

describe('the card this app carries, on the Instance screen’s key section — #3510', () => {
  /** A device connected to the hosted origin, pinned to `pin`, whose keys say `keys`. */
  function connectedTo(pin: string | undefined, keys?: 'needs-new-card') {
    const scripted = scriptedInstance({
      connected: true,
      ...(pin === undefined ? {} : { pin }),
      ...(keys === undefined
        ? {}
        : {
            keys: {
              kind: keys,
              text: INSTANCE_KEY_TEXT['needs-new-card'],
              pinned: pin ?? '',
              expected: SCRIPTED_NEW_FINGERPRINT,
            },
          }),
    });
    scripted.held.origin = HOSTED_ORIGIN;
    return scripted;
  }

  it('offers it after a rotation, and a different card still waits for the rider to confirm', async () => {
    const scripted = connectedTo(SCRIPTED_FINGERPRINT, 'needs-new-card');
    const next = hostedChoiceOf(`oyl-instance:${HOSTED_ORIGIN}#${SCRIPTED_NEW_FINGERPRINT}`);
    mounted = await mount(<InstanceView port={{ ...scripted.port, hostedChoice: () => next }} />);
    await settle();
    expect(text()).toContain(HOSTED_KEY_TEXT.lead('hosted.example'));
    await pressNamed(HOSTED_KEY_TEXT.button);
    expect(scripted.calls).toContain(`offerCard ${next?.card ?? ''}`);
    // Asked, not kept: the confirm step shows both, and nothing was confirmed.
    expect(text()).toContain(INSTANCE_KEY_TEXT['confirm-new-card']);
    expect(scripted.calls.some((call) => call.startsWith('confirmCard'))).toBe(false);
    expect(scripted.held.pin).toBe(SCRIPTED_FINGERPRINT);
  });

  it('pins it on a device that signed in with no card, as a pasted card pins', async () => {
    const scripted = connectedTo(undefined);
    mounted = await mount(<InstanceView port={{ ...scripted.port, hostedChoice: () => HOSTED }} />);
    await settle();
    await pressNamed(HOSTED_KEY_TEXT.button);
    expect(scripted.calls).toContain(`offerCard ${CARD}`);
    expect(scripted.held.pin).toBe(SCRIPTED_FINGERPRINT);
  });

  it('is not offered while the pin is already its card, nor for another instance', async () => {
    const trusted = connectedTo(SCRIPTED_FINGERPRINT);
    mounted = await mount(<InstanceView port={{ ...trusted.port, hostedChoice: () => HOSTED }} />);
    await settle();
    expect(hasButton(HOSTED_KEY_TEXT.button)).toBe(false);
    mounted.unmount();

    // A rotation this build does not carry yet: its card is the one the device already has.
    const behind = connectedTo(SCRIPTED_FINGERPRINT, 'needs-new-card');
    mounted = await mount(<InstanceView port={{ ...behind.port, hostedChoice: () => HOSTED }} />);
    await settle();
    expect(text()).toContain(INSTANCE_KEY_TEXT['needs-new-card']);
    expect(hasButton(HOSTED_KEY_TEXT.button)).toBe(false);
    mounted.unmount();

    const elsewhere = scriptedInstance({ connected: true });
    mounted = await mount(
      <InstanceView port={{ ...elsewhere.port, hostedChoice: () => HOSTED }} />,
    );
    await settle();
    expect(hasButton(HOSTED_KEY_TEXT.button)).toBe(false);
  });
});
