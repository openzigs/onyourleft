// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The minimum app version on `POST /v1/sealed` (#3510, ADR 0105 D-2.5),
 * through the real listener: after a compromised identity-key rotation the
 * operator names the first build carrying the new card, and every sealed
 * request from an older build — or one that states no version — is the
 * SEALED `app_update_required`, while a current build's request runs.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { SEALED_PROBE_PATH } from '@onyourleft/domain';

import {
  startIdentityInstance,
  testDevice,
  type IdentityInstance,
  type TestDevice,
} from '../auth/identity-testing.ts';
import { ERROR_STATUS } from '../errors.ts';
import { readServerConfig } from '../server-config.ts';
import { belowMinimumAppVersion } from './minimum-version.ts';
import { currentHybridKey, sealedCall, testRoutes, type Counter } from './sealed-testing.ts';

let world: IdentityInstance | undefined;
afterEach(async () => {
  await world?.close();
  world = undefined;
});

const COUNT = { method: 'POST', path: '/v1/test/count' } as const;
const PROBE = { method: 'POST', path: SEALED_PROBE_PATH, signer: null } as const;
const MINIMUM = '1.4.0';

async function start(
  options: Parameters<typeof startIdentityInstance>[0] = {},
): Promise<{ w: IdentityInstance; counter: Counter }> {
  const counter: Counter = { runs: 0 };
  world = await startIdentityInstance({ routes: testRoutes(counter), ...options });
  return { w: world, counter };
}

async function rider(w: IdentityInstance): Promise<{ device: TestDevice; token: string }> {
  const device = await testDevice();
  const signed = await w.signIn(device);
  return { device, token: signed.body.sessionToken as string };
}

describe('which app versions are older than the minimum — #3510', () => {
  it('compares the three numbers in order, as numbers', () => {
    expect(belowMinimumAppVersion('1.3.9', '1.4.0')).toBe(true);
    expect(belowMinimumAppVersion('0.9.9', '1.0.0')).toBe(true);
    expect(belowMinimumAppVersion('1.4.0', '1.4.0')).toBe(false);
    expect(belowMinimumAppVersion('1.4.1', '1.4.0')).toBe(false);
    expect(belowMinimumAppVersion('2.0.0', '1.4.0')).toBe(false);
    // Not as text: 10 is above 9.
    expect(belowMinimumAppVersion('1.10.0', '1.9.0')).toBe(false);
    expect(belowMinimumAppVersion('1.9.0', '1.10.0')).toBe(true);
  });

  it('counts no version, and anything that is not a version, as older', () => {
    for (const stated of [
      undefined,
      null,
      '',
      '1.4',
      '01.4.0',
      '10.4.0.0',
      140,
      '9999.9999.99999',
    ]) {
      expect(belowMinimumAppVersion(stated, '0.0.0'), String(stated)).toBe(true);
    }
  });
});

describe('the operator’s setting — #3510', () => {
  it('is off unless set, and must be a version the grammar accepts', () => {
    const off = readServerConfig({}, 1);
    expect(off.ok && off.config.minimumAppVersion).toBeUndefined();
    const set = readServerConfig({ minimumAppVersion: ' 1.4.0 ' }, 1);
    expect(set.ok && set.config.minimumAppVersion).toBe('1.4.0');
    for (const value of ['1.4', 'v1.4.0', '01.4.0', 'latest']) {
      const read = readServerConfig({ minimumAppVersion: value }, 1);
      expect(read.ok, value).toBe(false);
      expect(read.ok ? [] : read.problems, value).toContainEqual(
        expect.stringContaining('OYL_INSTANCE_MINIMUM_APP_VERSION'),
      );
    }
  });
});

describe('refusing an old build’s sealed requests — #3510, ADR 0105 D-2.5', () => {
  it('refuses an old build’s request SEALED, runs nothing, and runs a current build’s', async () => {
    const { w, counter } = await start({ minimumAppVersion: MINIMUM });
    const a = await rider(w);
    const signed = { ...COUNT, token: a.token, signer: a.device.signingKey };

    const old = await sealedCall(w, { ...signed, appVersion: '1.3.9' });
    // Sealed: the outer answer is the envelope, and the refusal is inside it.
    expect(old.status).toBe(200);
    expect(old.reply?.status).toBe(ERROR_STATUS.app_update_required);
    expect(old.body).toMatchObject({ error: { code: 'app_update_required' } });
    expect(counter.runs).toBe(0);

    const current = await sealedCall(w, { ...signed, appVersion: MINIMUM });
    expect(current.reply?.status).toBe(204);
    expect(counter.runs).toBe(1);
    const newer = await sealedCall(w, { ...signed, appVersion: '1.10.0' });
    expect(newer.reply?.status).toBe(204);
    expect(counter.runs).toBe(2);
  });

  it('refuses a request that states no version: every build older than #3913 states none', async () => {
    const { w, counter } = await start({ minimumAppVersion: MINIMUM });
    const a = await rider(w);
    const none = await sealedCall(w, { ...COUNT, token: a.token, signer: a.device.signingKey });
    expect(none.body).toMatchObject({ error: { code: 'app_update_required' } });
    expect(counter.runs).toBe(0);
  });

  it('refuses an old build’s probe too, and answers a current build’s', async () => {
    const { w } = await start({ minimumAppVersion: MINIMUM });
    const old = await sealedCall(w, { ...PROBE, appVersion: '1.0.0' });
    expect(old.reply?.status).toBe(ERROR_STATUS.app_update_required);
    expect(old.body).toMatchObject({ error: { code: 'app_update_required' } });
    const current = await sealedCall(w, { ...PROBE, appVersion: MINIMUM });
    expect(current.reply?.status).toBe(200);
    expect(current.body).toMatchObject({ hybrid: false });
  });

  it('still counts the old build that called, for the owner to read', async () => {
    const { w } = await start({ minimumAppVersion: MINIMUM });
    const a = await rider(w);
    await sealedCall(w, {
      ...COUNT,
      token: a.token,
      signer: a.device.signingKey,
      appVersion: '1.3.9',
    });
    await sealedCall(w, { ...PROBE, appVersion: '1.2.0' });
    const numbers = w.sealed.versions.numbers();
    expect(numbers.classical.get('1.3.9')).toBe(1);
    expect(numbers.probes.get('1.2.0')).toBe(1);
  });

  it('tells an old build to update before the early refusal of v: 1 sends it to probe again', async () => {
    const { w, counter } = await start({ minimumAppVersion: MINIMUM, refuseClassical: true });
    await w.instanceKeys.rotate({ hybrid: true });
    const a = await rider(w);
    const old = await sealedCall(w, {
      ...COUNT,
      token: a.token,
      signer: a.device.signingKey,
      appVersion: '1.3.9',
    });
    expect(old.reply?.status).toBe(ERROR_STATUS.app_update_required);
    expect(counter.runs).toBe(0);
    const current = await sealedCall(w, {
      ...COUNT,
      token: a.token,
      signer: a.device.signingKey,
      appVersion: MINIMUM,
      instanceKey: await currentHybridKey(w),
    });
    expect(current.reply?.status).toBe(204);
  });

  it('refuses nothing for its version on an instance with no minimum', async () => {
    const { w, counter } = await start();
    const a = await rider(w);
    const none = await sealedCall(w, { ...COUNT, token: a.token, signer: a.device.signingKey });
    expect(none.reply?.status).toBe(204);
    const old = await sealedCall(w, {
      ...COUNT,
      token: a.token,
      signer: a.device.signingKey,
      appVersion: '0.0.1',
    });
    expect(old.reply?.status).toBe(204);
    expect(counter.runs).toBe(2);
  });
});
