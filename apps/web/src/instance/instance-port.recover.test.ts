// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A rider who lost every device recovers the account with a code, and keeps
 * a recovery address — against the REAL instance** — #3742.
 *
 * `apps/instance`'s own handler, identity, sealed routes and a real SQLite
 * file, reached through {@link InstancePortDependencies.send} with no network,
 * as `instance-port.invite.test.ts` reaches them. Each device is its own store
 * harness — the store's real non-extractable key in its own IndexedDB — so "a
 * new phone" is a fresh store with a key the instance has never seen. Every
 * outcome is read BACK the way the Instance screen reads it:
 * `InstancePort.current`, which asks the instance who this session is, and
 * `InstancePort.devices`, which lists the keys and the addresses.
 *
 * `apps/instance` is imported by a computed path, as `instance-port.test.ts`
 * explains; the shape it is used through is written down here.
 */

import { toHex, unixSeconds } from '@onyourleft/domain';
import { ensureDeviceSigningKey } from '@onyourleft/store';
import { createStoreHarness, type StoreHarness } from '@onyourleft/store/testing';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { ensureLocalAthlete, LOCAL_ATHLETE } from '../local-athlete';
import { WEB_BUILD_TEXT } from './instance-pin';
import {
  createInstancePort,
  instanceEraser,
  RECOVER_REFUSAL_TEXT,
  RECOVERY_ADDRESS_REFUSAL_TEXT,
  RECOVERY_NUDGE_STORAGE_KEY,
  type InstancePortDependencies,
  type InstanceStorage,
} from './instance-port';
import type { InstanceSend } from './instance-transport';
import { readInstanceAccount } from './sign-in';
import { LOADED_FROM_A_WEBSITE, LOADED_LOCALLY } from './testing';

interface RecoverWorld {
  readonly instance: { handler(request: Request): Promise<Response> };
  readonly instanceKeys: {
    show(): Promise<{ readonly card: string }>;
    /** The pass a running instance makes on its timer: re-signs its statements. */
    maintain(): Promise<unknown>;
  };
  readonly clock: { ms: number };
  /** What the instance mailed for a recovery, newest last (email recovery on). */
  readonly confirmations: readonly { readonly address: string; readonly token: string }[];
  close(): Promise<void>;
}

interface IdentityTesting {
  readonly TEST_ORIGIN: string;
  startIdentityInstance(options?: { emailRecovery?: boolean }): Promise<RecoverWorld>;
}

const INSTANCE_TESTING = new URL('../../../instance/src/auth/identity-testing.ts', import.meta.url)
  .href;
const NOW = unixSeconds(1_790_000_000);
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

let testing: IdentityTesting;
const worlds: RecoverWorld[] = [];
const harnesses: StoreHarness[] = [];

beforeAll(async () => {
  testing = (await import(/* @vite-ignore */ INSTANCE_TESTING)) as IdentityTesting;
});

afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close();
  for (const harness of harnesses.splice(0)) await harness.destroy();
});

/** Every request handed to the instance's own handler, by the path the wire carries. */
function wire(
  world: RecoverWorld,
  refuse: (path: string) => boolean = () => false,
): InstanceSend & { readonly paths: string[] } {
  const paths: string[] = [];
  const send = ((url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    paths.push(path);
    if (refuse(path)) return Promise.reject(new TypeError('offline'));
    return world.instance.handler(new Request(url, init));
  }) as InstanceSend & { paths: string[] };
  send.paths = paths;
  return send;
}

function deviceStorage(): InstanceStorage & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
    get length() {
      return map.size;
    },
    key: (index) => [...map.keys()][index] ?? null,
  };
}

/** A device — its own store, its own key, its own storage — on the world's clock. */
function device(send: InstanceSend, world: RecoverWorld, loadedFrom = LOADED_LOCALLY) {
  const store = createStoreHarness();
  harnesses.push(store);
  const storage = deviceStorage();
  const dependencies: InstancePortDependencies = {
    storage,
    loadedFrom,
    ensureLocalAthlete: () => store.write(async (open) => ensureLocalAthlete(open, NOW)),
    signingKey: () => store.write(async (open) => ensureDeviceSigningKey(open, LOCAL_ATHLETE)),
    send,
    now: () => world.clock.ms,
  };
  const publicKey = async (): Promise<string> => toHex((await dependencies.signingKey()).publicKey);
  return { storage, dependencies, publicKey, port: createInstancePort(dependencies) };
}

async function world(options: { emailRecovery?: boolean } = {}) {
  const started = await testing.startIdentityInstance(options);
  worlds.push(started);
  return { world: started, card: (await started.instanceKeys.show()).card };
}

/** A rider who registered on one phone, and the ten codes they were shown. */
async function registered(options: { emailRecovery?: boolean } = {}) {
  const { world: started, card } = await world(options);
  const send = wire(started);
  const phone = device(send, started);
  const outcome = await phone.port.connect(testing.TEST_ORIGIN, 'Anna', card);
  if (outcome.kind !== 'connected' || outcome.recoveryCodes === undefined) {
    throw new Error('the rider did not register');
  }
  const athleteId = readInstanceAccount(phone.storage)?.instanceAthleteId;
  if (athleteId === undefined) throw new Error('no athlete kept');
  return { world: started, card, send, phone, codes: outcome.recoveryCodes, athleteId };
}

describe('recovering an account with a recovery code — #3742', () => {
  it('registers, loses the key, recovers with a code on a fresh store, and signs in as the same athlete', async () => {
    const { world: started, card, send, codes, athleteId } = await registered();
    expect(codes).toHaveLength(10);

    // The phone is gone: a new one is a fresh store, with a key never seen.
    const newPhone = device(send, started);
    expect(await newPhone.port.current()).toEqual({ kind: 'not-connected' });
    expect(await newPhone.port.recover(card, codes[3] ?? '', false)).toEqual({
      kind: 'connected',
    });

    // Read back as the screen reads it: the instance says this is Anna…
    expect(await newPhone.port.current()).toMatchObject({ kind: 'connected', displayName: 'Anna' });
    // …the same athlete id the first phone was given…
    expect(readInstanceAccount(newPhone.storage)?.instanceAthleteId).toBe(athleteId);
    // …and the account now holds this phone's key beside the lost one.
    const listed = await newPhone.port.devices();
    expect(listed.kind).toBe('listed');
    if (listed.kind !== 'listed') return;
    expect(listed.devices).toHaveLength(2);
    expect(listed.devices.find((each) => each.thisDevice)?.publicKey).toBe(
      await newPhone.publicKey(),
    );
  });

  it('accepts a code typed with capitals and spaces, as the instance reads one', async () => {
    const { world: started, card, send, codes } = await registered();
    const typed = (codes[0] ?? '').toUpperCase().replace(/-/g, ' ');
    const newPhone = device(send, started);
    expect(await newPhone.port.recover(card, typed, false)).toEqual({ kind: 'connected' });
  });

  it('spends a code once: the same code on another new device is refused, and signs nothing in', async () => {
    const { world: started, card, send, codes } = await registered();
    const code = codes[0] ?? '';
    expect((await device(send, started).port.recover(card, code, false)).kind).toBe('connected');
    const third = device(send, started);
    expect(await third.port.recover(card, code, false)).toEqual({
      kind: 'refused',
      text: RECOVER_REFUSAL_TEXT.code_used,
    });
    expect(await third.port.current()).toEqual({ kind: 'not-connected' });
  });

  it('refuses a code the account never had', async () => {
    const { world: started, card, send } = await registered();
    const stranger = device(send, started);
    expect(await stranger.port.recover(card, 'aaaa-bbbb-cccc-dddd', false)).toEqual({
      kind: 'refused',
      text: RECOVER_REFUSAL_TEXT.code_unknown,
    });
    expect(await stranger.port.current()).toEqual({ kind: 'not-connected' });
  });

  it('refuses a device already on an account, and says to connect instead', async () => {
    const { card, phone, codes } = await registered();
    expect(await phone.port.recover(card, codes[0] ?? '', false)).toEqual({
      kind: 'refused',
      text: RECOVER_REFUSAL_TEXT.key_in_use,
    });
  });

  it('with the full reset, answers ten new codes once: the old ones stop working, a new one recovers', async () => {
    const { world: started, card, send, codes, athleteId } = await registered();
    const newPhone = device(send, started);
    const outcome = await newPhone.port.recover(card, codes[0] ?? '', true);
    expect(outcome.kind).toBe('connected');
    const fresh = outcome.recoveryCodes ?? [];
    expect(fresh).toHaveLength(10);
    expect(fresh.some((code) => codes.includes(code))).toBe(false);

    expect(await device(send, started).port.recover(card, codes[1] ?? '', false)).toEqual({
      kind: 'refused',
      text: RECOVER_REFUSAL_TEXT.code_unknown,
    });
    const another = device(send, started);
    expect(await another.port.recover(card, fresh[0] ?? '', false)).toEqual({
      kind: 'connected',
    });
    expect(readInstanceAccount(another.storage)?.instanceAthleteId).toBe(athleteId);
  });

  it('keeps the new codes when the sign-in after a reset fails, and the added key signs in later', async () => {
    const { world: started, card, codes, athleteId } = await registered();
    // The recover's own challenge is the first; the sign-in's is the second.
    let challenges = 0;
    const flaky = wire(started, (path) => path === '/v1/auth/challenge' && ++challenges === 2);
    const newPhone = device(flaky, started);
    const outcome = await newPhone.port.recover(card, codes[0] ?? '', true);
    expect(outcome).toMatchObject({ kind: 'refused', text: RECOVER_REFUSAL_TEXT['not-signed-in'] });
    expect(outcome.recoveryCodes).toHaveLength(10);
    expect(await newPhone.port.current()).toEqual({ kind: 'not-connected' });

    // The screen holds them, and they read back when it is drawn again,
    // though no account is stored yet: no erase happened (#3753).
    newPhone.port.holdRecoveryCodes(outcome.recoveryCodes);
    expect(readInstanceAccount(newPhone.storage)).toBeUndefined();
    expect(newPhone.port.unkeptRecoveryCodes()).toEqual(outcome.recoveryCodes);

    // The key was added: connecting with the card signs in as the same rider.
    expect((await newPhone.port.connect(testing.TEST_ORIGIN, '', card)).kind).toBe('connected');
    expect(readInstanceAccount(newPhone.storage)?.instanceAthleteId).toBe(athleteId);
    expect(newPhone.port.unkeptRecoveryCodes()).toEqual(outcome.recoveryCodes);
  });

  it('sends nothing for an empty code, a link, or a copy of the app a website served', async () => {
    const { world: started, card, codes } = await registered();
    const send = wire(started);
    const newPhone = device(send, started);
    expect(await newPhone.port.recover(card, '  ', false)).toEqual({
      kind: 'refused',
      text: RECOVER_REFUSAL_TEXT.empty,
    });
    expect(await newPhone.port.recover(card, 'https://ride.example/recover?c=1', false)).toEqual({
      kind: 'refused',
      text: RECOVER_REFUSAL_TEXT.link,
    });
    const website = device(send, started, LOADED_FROM_A_WEBSITE);
    expect(await website.port.recover(card, codes[0] ?? '', false)).toEqual({
      kind: 'refused',
      text: WEB_BUILD_TEXT,
    });
    expect(send.paths).toEqual([]);
  });
});

/**
 * Every request handed to the instance, by path, where the answer to the
 * first sealed REQUEST is lost on the way back: the instance has acted on it.
 * Since #3913 the first sealed post of a new pin is its probe (ADR 0109 D-5),
 * which is answered; the one lost is the next.
 */
function losingFirstSealedAnswer(world: RecoverWorld): InstanceSend & { readonly paths: string[] } {
  const paths: string[] = [];
  let sealed = 0;
  const send = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    paths.push(path);
    const answer = await world.instance.handler(new Request(url, init));
    if (path === '/v1/sealed' && ++sealed === 2) throw new TypeError('the answer was lost');
    return answer;
  }) as InstanceSend & { paths: string[] };
  send.paths = paths;
  return send;
}

describe('a full reset whose answer was lost — #3753', () => {
  it('says the codes may already be replaced, and asking again the same way shows new ones', async () => {
    const { world: started, card, send, codes, athleteId } = await registered();
    const newPhone = device(losingFirstSealedAnswer(started), started);
    expect(await newPhone.port.recover(card, codes[0] ?? '', true)).toEqual({
      kind: 'refused',
      text: RECOVER_REFUSAL_TEXT['no-answer-reset'],
    });
    expect(await newPhone.port.current()).toEqual({ kind: 'not-connected' });

    const again = await newPhone.port.recover(card, codes[0] ?? '', true);
    expect(again.kind).toBe('connected');
    const shown = again.recoveryCodes ?? [];
    expect(shown).toHaveLength(10);
    // Read back: signed in as the same rider, and the codes shown are the ones in force.
    expect(await newPhone.port.current()).toMatchObject({ kind: 'connected', displayName: 'Anna' });
    expect(readInstanceAccount(newPhone.storage)?.instanceAthleteId).toBe(athleteId);
    expect(await device(send, started).port.recover(card, codes[1] ?? '', false)).toEqual({
      kind: 'refused',
      text: RECOVER_REFUSAL_TEXT.code_unknown,
    });
    const another = device(send, started);
    expect((await another.port.recover(card, shown[0] ?? '', false)).kind).toBe('connected');
    expect(readInstanceAccount(another.storage)?.instanceAthleteId).toBe(athleteId);
  });

  it('asked again without the reset, says the device is on an account and how to see new codes', async () => {
    const { world: started, card, codes } = await registered();
    const newPhone = device(losingFirstSealedAnswer(started), started);
    await newPhone.port.recover(card, codes[0] ?? '', true);
    expect(await newPhone.port.recover(card, codes[0] ?? '', false)).toEqual({
      kind: 'refused',
      text: RECOVER_REFUSAL_TEXT.key_in_use,
    });
    // …and doing what that says still works.
    const again = await newPhone.port.recover(card, codes[0] ?? '', true);
    expect(again.kind).toBe('connected');
    expect(again.recoveryCodes).toHaveLength(10);
  });

  it('once the device has signed in with the codes shown, asking again is refused', async () => {
    const { world: started, card, send, codes } = await registered();
    const newPhone = device(send, started);
    expect((await newPhone.port.recover(card, codes[0] ?? '', true)).kind).toBe('connected');
    expect(await newPhone.port.recover(card, codes[0] ?? '', true)).toEqual({
      kind: 'refused',
      text: RECOVER_REFUSAL_TEXT.key_in_use,
    });
  });
});

describe('the pinning check and the device’s storage — #3753', () => {
  it('sends nothing but the keys read, and stores nothing, for a card the served keys do not verify under', async () => {
    const { world: started, card, codes } = await registered();
    // Another instance's card for the same address: its identity is not this one's.
    const { card: otherCard } = await world();
    expect(otherCard).not.toBe(card);
    const send = wire(started);
    const newPhone = device(send, started);
    const outcome = await newPhone.port.recover(otherCard, codes[0] ?? '', false);
    expect(outcome.kind).toBe('refused');
    expect(outcome.recoveryCodes).toBeUndefined();
    expect(send.paths).toEqual(['/v1/instance/keys']);
    expect([...newPhone.storage.map.keys()]).toEqual([]);
    // The code was not spent: the right card still recovers with it.
    expect((await newPhone.port.recover(card, codes[0] ?? '', false)).kind).toBe('connected');
  });

  it('holds unkept codes in memory only, and forgets them on disconnect', async () => {
    const { phone, codes } = await registered();
    expect(phone.port.unkeptRecoveryCodes()).toBeUndefined();
    phone.port.holdRecoveryCodes(codes);
    expect(phone.port.unkeptRecoveryCodes()).toEqual(codes);
    const kept = [...phone.storage.map.values()].join('\n').toLowerCase().replace(/[\s-]/g, '');
    for (const code of codes) expect(kept).not.toContain(code.replace(/-/g, ''));
    // A reload is a new port over the same storage: nothing to read back.
    expect(createInstancePort(phone.dependencies).unkeptRecoveryCodes()).toBeUndefined();
    phone.port.holdRecoveryCodes([]);
    expect(phone.port.unkeptRecoveryCodes()).toBeUndefined();
    phone.port.holdRecoveryCodes(codes);
    await phone.port.disconnect();
    expect(phone.port.unkeptRecoveryCodes()).toBeUndefined();
  });

  it('forgets unkept codes when Erase everything removes the sign-in (#3753)', async () => {
    const { phone, codes } = await registered();
    phone.port.holdRecoveryCodes(codes);
    expect(phone.port.unkeptRecoveryCodes()).toEqual(codes);
    // The erase touches storage only and the tab is not reloaded: the same port lives on.
    instanceEraser(phone.storage).forget();
    expect(phone.port.unkeptRecoveryCodes()).toBeUndefined();
    // Codes held after the erase are new codes, and are kept.
    phone.port.holdRecoveryCodes(codes);
    expect(phone.port.unkeptRecoveryCodes()).toEqual(codes);
  });
});

describe('recovery addresses, given, confirmed and cleared — #3742', () => {
  it('adds an address with the mailed code, lists it held for a week, and clears it', async () => {
    const { world: started, phone } = await registered({ emailRecovery: true });
    expect(await phone.port.addRecoveryAddress(' anna@example.org ')).toEqual({ kind: 'done' });
    const mailed = started.confirmations.at(-1);
    expect(mailed?.address).toBe('anna@example.org');
    // Nothing is bound until the code is typed.
    const before = await phone.port.devices();
    expect(before.kind === 'listed' ? before.addresses : undefined).toEqual([]);

    expect(await phone.port.confirmRecoveryAddress(mailed?.token.toUpperCase() ?? '')).toEqual({
      kind: 'done',
    });
    const listed = await phone.port.devices();
    expect(listed.kind).toBe('listed');
    if (listed.kind !== 'listed') return;
    expect(listed.addresses).toHaveLength(1);
    const [added] = listed.addresses;
    expect(added?.address).toBe('anna@example.org');
    expect(added?.boundByKey).toBe(await phone.publicKey());
    // Held for its first week from when it was confirmed.
    expect(typeof added?.confirmedAt).toBe('number');
    expect(added?.heldUntil).toBe((added?.confirmedAt ?? 0) + WEEK_MS / 1000);

    // In its first week the key that gave it clears it with no step-up.
    expect(await phone.port.clearRecoveryAddress('anna@example.org', '')).toEqual({
      kind: 'done',
    });
    const after = await phone.port.devices();
    expect(after.kind === 'listed' ? after.addresses : undefined).toEqual([]);
  });

  it('clears an established address only with a recovery code, which is checked and not spent', async () => {
    const { world: started, card, send, phone, codes } = await registered({ emailRecovery: true });
    await phone.port.addRecoveryAddress('anna@example.org');
    await phone.port.confirmRecoveryAddress(started.confirmations.at(-1)?.token ?? '');
    // A week passes for the instance and the phone; the instance re-signs its
    // key statements on its timer, as a running one does.
    started.clock.ms += WEEK_MS + 1000;
    await started.instanceKeys.maintain();
    const established = await phone.port.devices();
    expect(established.kind === 'listed' ? established.addresses[0]?.heldUntil : undefined).toBe(
      null,
    );

    expect(await phone.port.clearRecoveryAddress('anna@example.org', '')).toEqual({
      kind: 'refused',
      text: RECOVERY_ADDRESS_REFUSAL_TEXT.step_up_required,
    });
    expect(
      await phone.port.clearRecoveryAddress('anna@example.org', 'aaaa-bbbb-cccc-dddd'),
    ).toEqual({ kind: 'refused', text: RECOVER_REFUSAL_TEXT.code_unknown });
    expect(await phone.port.clearRecoveryAddress('anna@example.org', codes[0] ?? '')).toEqual({
      kind: 'done',
    });
    const cleared = await phone.port.devices();
    expect(cleared.kind === 'listed' ? cleared.addresses : undefined).toEqual([]);
    // Checked, not spent: the same code still recovers the account.
    expect((await device(send, started).port.recover(card, codes[0] ?? '', false)).kind).toBe(
      'connected',
    );
  });

  it('refuses a wrong mailed code, and binds nothing', async () => {
    const { phone } = await registered({ emailRecovery: true });
    await phone.port.addRecoveryAddress('anna@example.org');
    expect(await phone.port.confirmRecoveryAddress('zzzz-zzzz')).toEqual({
      kind: 'refused',
      text: RECOVERY_ADDRESS_REFUSAL_TEXT.code_unknown,
    });
    const listed = await phone.port.devices();
    expect(listed.kind === 'listed' ? listed.addresses : undefined).toEqual([]);
  });

  it('says so where the server sends no mail, and keeps nothing', async () => {
    const { phone } = await registered();
    expect(await phone.port.addRecoveryAddress('anna@example.org')).toEqual({
      kind: 'refused',
      text: RECOVERY_ADDRESS_REFUSAL_TEXT.not_found,
    });
  });

  it('refuses what is not an address, as the instance does', async () => {
    const { phone } = await registered({ emailRecovery: true });
    expect(await phone.port.addRecoveryAddress('not an address')).toEqual({
      kind: 'refused',
      text: RECOVERY_ADDRESS_REFUSAL_TEXT.validation_failed,
    });
  });
});

describe('the one-device nudge, set aside — #3742', () => {
  it('is set aside for this account on this device only, and a new account meets it again', async () => {
    const { world: started, card, send, phone } = await registered();
    expect(phone.port.recoveryNudgeDismissed()).toBe(false);
    phone.port.dismissRecoveryNudge();
    // Read back through a new port over the same storage: a reload.
    expect(createInstancePort(phone.dependencies).recoveryNudgeDismissed()).toBe(true);

    // Disconnecting forgets it with the account.
    await phone.port.disconnect();
    expect(phone.storage.map.has(RECOVERY_NUDGE_STORAGE_KEY)).toBe(false);

    // Another rider on the same storage is a different account: not set aside.
    phone.storage.setItem(
      RECOVERY_NUDGE_STORAGE_KEY,
      JSON.stringify({ origin: testing.TEST_ORIGIN, athleteId: 'someone-else' }),
    );
    const other = device(send, started);
    other.storage.setItem(
      RECOVERY_NUDGE_STORAGE_KEY,
      phone.storage.getItem(RECOVERY_NUDGE_STORAGE_KEY) ?? '',
    );
    await other.port.connect(testing.TEST_ORIGIN, 'Bea', card);
    expect(other.port.recoveryNudgeDismissed()).toBe(false);
  });

  it('is forgotten by Erase everything, with the sign-in (#3753)', async () => {
    const { phone } = await registered();
    phone.port.dismissRecoveryNudge();
    expect(phone.storage.map.has(RECOVERY_NUDGE_STORAGE_KEY)).toBe(true);
    instanceEraser(phone.storage).forget();
    expect(phone.storage.map.has(RECOVERY_NUDGE_STORAGE_KEY)).toBe(false);
    expect(createInstancePort(phone.dependencies).recoveryNudgeDismissed()).toBe(false);
  });
});
