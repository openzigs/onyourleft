// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #5059: what Home says in the copy that opens in a browser, read through the
 * real shell and audited — and that no other build says any of it.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BluetoothPort } from '@onyourleft/sensors/web-bluetooth';
import { athleteId } from '@onyourleft/store';

import { auditAccessibility, formatViolations } from '../a11y/audit';
import { stubAnalysis } from '../analysis/testing';
import { sealedBuildOffered } from '../instance/instance-pin';
import type { InstancePort } from '../instance/instance-port';
import { scriptedInstance } from '../instance/testing';
import { AppShell } from '../shell/AppShell';
import { mount, settle, type Mounted } from '../testing/mount';

import {
  NO_TRAINER_INSTEAD,
  NO_TRAINER_LABEL,
  NO_TRAINER_STILL_WORKS,
  RIDES_IN_THIS_BROWSER,
} from './BrowserCopyNotice';
import { APP_STORE_URL, GOOGLE_PLAY_URL } from './store-links';

let mounted: Mounted | undefined;
beforeEach(() => {
  globalThis.location.hash = '#/';
});
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllEnvs();
});

const BLUETOOTH: BluetoothPort = {
  getAvailability: () => Promise.resolve(true),
  requestDevice: () => Promise.reject(new Error('no chooser in a test')),
};

/** Home, in a build of `channel`, in a browser with Bluetooth or without. */
async function home(
  channel: string,
  bluetooth: BluetoothPort | undefined,
  instance?: InstancePort,
): Promise<string> {
  vi.stubEnv('VITE_OYL_RELEASE_CHANNEL', channel);
  mounted = await mount(
    <AppShell
      capabilities={{ bluetooth, secureContext: true }}
      analysis={stubAnalysis(athleteId('athlete-a'), [])}
      instance={instance}
    />,
  );
  await settle();
  await settle();
  const violations = auditAccessibility(document);
  expect(violations.length === 0 ? '' : formatViolations(violations)).toBe('');
  return (document.querySelector('main')?.textContent ?? '').replace(/\s+/g, ' ');
}

const hrefs = (): (string | null)[] =>
  [...document.querySelectorAll('main .oyl-home > .oyl-status a')].map((a) =>
    a.getAttribute('href'),
  );

describe('Home in the copy that opens in a browser — #5059', () => {
  it('says a browser with no Bluetooth cannot reach a trainer, what works, and where the apps are', async () => {
    const text = await home('web', undefined);
    expect(text).toContain(NO_TRAINER_LABEL);
    expect(text).toContain(NO_TRAINER_INSTEAD);
    expect(text).toContain(NO_TRAINER_STILL_WORKS);
    expect(hrefs()).toEqual([
      APP_STORE_URL,
      GOOGLE_PLAY_URL,
      '#/devices',
      '#/transfer/selected/everything',
    ]);
    // Before anything a rider could press to ride.
    const first = document.querySelector('.oyl-home')?.firstElementChild;
    expect(first?.textContent).toContain(NO_TRAINER_LABEL);
  });

  it('says nothing about Bluetooth in a browser that has it, and still says where the rides are', async () => {
    const text = await home('web', BLUETOOTH);
    expect(text).not.toContain(NO_TRAINER_LABEL);
    expect(text).toContain(RIDES_IN_THIS_BROWSER);
    expect(hrefs()).toEqual(['#/transfer/selected/everything']);
    const kept = document.querySelector('.oyl-home > [data-oyl-kept-visible]');
    expect(kept?.textContent).toContain('deletes them');
  });

  it('says the same with an instance connected, which this copy cannot sync with, and asks it nothing', async () => {
    // ADR 0047 D-11: any address but the rider's own computer. If this is ever
    // true, a ride here can have a second copy, and these words are wrong.
    expect(sealedBuildOffered({ native: false, href: 'https://ride.example/' })).toBe(false);
    const { calls, port } = scriptedInstance({ connected: true });
    const text = await home('web', BLUETOOTH, port);
    expect(text).toContain(
      'Rides you record here are kept in this browser, on this device. They are not copied to any ' +
        'other browser, and clearing this browser’s browsing data deletes them.',
    );
    expect(text).not.toMatch(/sync|your instance/);
    expect(calls).toEqual([]);
    // And the privacy policy, which names what a rider can do about a copy.
    const policy = readFileSync(
      join(import.meta.dirname, '../../../../docs/privacy-policy.md'),
      'utf8',
    ).replace(/\s+/g, ' ');
    expect(policy).toContain('This copy cannot sync your rides with an instance');
    expect(policy).not.toContain('or sync them with an instance');
  });

  it('says neither in any other build', async () => {
    for (const channel of ['', 'play', 'app-store']) {
      const text = await home(channel, undefined);
      expect(text, channel).not.toContain(NO_TRAINER_LABEL);
      expect(text, channel).not.toContain(RIDES_IN_THIS_BROWSER);
      mounted?.unmount();
      mounted = undefined;
    }
  });
});

describe('where the apps are — #5059', () => {
  it('is where README.md says they are', () => {
    // Not `new URL(…, import.meta.url)`, which Vite rewrites under jsdom.
    const readme = readFileSync(join(import.meta.dirname, '../../../../README.md'), 'utf8');
    expect(readme).toContain(APP_STORE_URL);
    expect(readme).toContain(GOOGLE_PLAY_URL);
  });
});
