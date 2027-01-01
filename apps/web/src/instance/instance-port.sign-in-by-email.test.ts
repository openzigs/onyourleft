// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Signing in by email on a new device, against the REAL instance** —
 * #3908, ADR 0105 D-2.3.
 *
 * `apps/instance`'s own handler, identity and sealed routes over a real
 * SQLite file, reached through {@link InstancePortDependencies.send} with no
 * network, as `instance-port.sign-up.test.ts` reaches them. A rider signs up
 * on one phone with a username and a recovery address, confirms the address
 * with the code mailed to it, and a week later — the address's hold over — a
 * new phone asks for a sign-in mail by the username or the address, types the
 * code the instance mailed, and is read back signed in as the same athlete,
 * through `InstancePort.current` as the Instance screen reads it.
 *
 * `apps/instance` is imported by a computed path, as `instance-port.test.ts`
 * explains; the shape it is used through is written down here.
 */

import { unixSeconds } from '@onyourleft/domain';
import { ensureDeviceSigningKey } from '@onyourleft/store';
import { createStoreHarness, type StoreHarness } from '@onyourleft/store/testing';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { ensureLocalAthlete, LOCAL_ATHLETE } from '../local-athlete';
import {
  CONNECT_REFUSAL_TEXT,
  createInstancePort,
  MAILED_RECOVER_REFUSAL_TEXT,
  SIGN_IN_MAIL_REFUSAL_TEXT,
  type InstancePortDependencies,
  type InstanceStorage,
  type SignUpDetails,
} from './instance-port';
import type { InstanceSend } from './instance-transport';
import { readInstanceAccount, writeInstanceAccount } from './sign-in';
import { LOADED_FROM_A_WEBSITE, LOADED_LOCALLY } from './testing';

interface Mailed {
  readonly address: string;
  readonly token: string;
}

interface MailWorld {
  readonly instance: { handler(request: Request): Promise<Response> };
  readonly instanceKeys: {
    show(): Promise<{ readonly card: string }>;
    /** The pass a running instance makes on its timer: re-signs its statements. */
    maintain(): Promise<unknown>;
  };
  readonly clock: { ms: number };
  /** Sign-in codes the instance mailed, newest last. */
  readonly mail: readonly Mailed[];
  /** Codes confirming a recovery address, newest last. */
  readonly confirmations: readonly Mailed[];
  freshRead<T>(read: (store: StoreReads) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

interface StoreReads {
  findAthleteByUsername(username: string): Promise<string | undefined>;
}

interface IdentityTesting {
  readonly TEST_ORIGIN: string;
  startIdentityInstance(options?: {
    usernames?: 'off' | 'on' | 'required';
    emailRecovery?: boolean;
    config?: { usernames?: 'off' | 'on' | 'required' };
  }): Promise<MailWorld>;
}

const INSTANCE_TESTING = new URL('../../../instance/src/auth/identity-testing.ts', import.meta.url)
  .href;
const NOW = unixSeconds(1_790_000_000);
/** A new recovery address recovers nothing for its first week (ADR 0047 D-8). */
const PAST_THE_HOLD_MS = (7 * 24 * 60 * 60 + 1) * 1000;
/** A mailed code works for 30 minutes (`EMAIL_RECOVERY_LIFETIME_SECONDS`). */
const MAILED_CODE_LIFETIME_MS = 30 * 60 * 1000;

let testing: IdentityTesting;
const worlds: MailWorld[] = [];
const harnesses: StoreHarness[] = [];

beforeAll(async () => {
  testing = (await import(/* @vite-ignore */ INSTANCE_TESTING)) as IdentityTesting;
});

afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close();
  for (const harness of harnesses.splice(0)) await harness.destroy();
});

function wire(world: MailWorld): InstanceSend & { readonly paths: string[] } {
  const paths: string[] = [];
  const send = ((url: string, init: RequestInit) => {
    paths.push(new URL(url).pathname);
    return world.instance.handler(new Request(url, init));
  }) as InstanceSend & { paths: string[] };
  send.paths = paths;
  return send;
}

function deviceStorage(): InstanceStorage {
  const map = new Map<string, string>();
  return {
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
function device(send: InstanceSend, world: MailWorld, loadedFrom = LOADED_LOCALLY) {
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
  return { storage, port: createInstancePort(dependencies) };
}

async function hosted(
  options: { usernames?: 'off' | 'on' | 'required'; emailRecovery?: boolean } = {},
) {
  const usernames = options.usernames ?? 'required';
  const world = await testing.startIdentityInstance({
    usernames,
    emailRecovery: options.emailRecovery ?? true,
    config: { usernames },
  });
  worlds.push(world);
  const send = wire(world);
  const { card } = await world.instanceKeys.show();
  return { world, send, card };
}

/** The mail queue runs after the instance answers: wait for it to have sent `count`. */
async function mailed(world: MailWorld, count: number): Promise<readonly Mailed[]> {
  for (let tries = 0; tries < 100 && world.mail.length < count; tries += 1) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }
  return world.mail;
}

/** Let any mail the instance queued go out, so a test can say none did. */
async function queueDrained(): Promise<void> {
  for (let tries = 0; tries < 20; tries += 1) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

const ANNA: SignUpDetails = {
  username: 'Anna_R',
  recoveryEmail: 'anna@example.org',
  confirmsAdult: true,
  consentsToHealthData: true,
};

/**
 * Anna signs up on her phone with a username and a recovery address, confirms
 * the address with the code mailed to it, and her account's athlete id and
 * recovery codes are kept. With `established`, a week passes: her address may
 * now sign her in.
 */
async function anna(world: MailWorld, send: InstanceSend, card: string, established = true) {
  const phone = device(send, world);
  const outcome = await phone.port.connect(testing.TEST_ORIGIN, 'Anna', card, ANNA);
  if (outcome.kind !== 'connected') throw new Error(`Anna did not sign up: ${outcome.kind}`);
  const confirmation = world.confirmations.at(-1);
  if (confirmation === undefined) throw new Error('no confirmation was mailed');
  expect(await phone.port.confirmRecoveryAddress(confirmation.token)).toEqual({ kind: 'done' });
  if (established) {
    world.clock.ms += PAST_THE_HOLD_MS;
    // A running instance re-signs its keys on its timer; a week on, it has.
    await world.instanceKeys.maintain();
  }
  const athleteId = readInstanceAccount(phone.storage)?.instanceAthleteId;
  if (athleteId === undefined) throw new Error('no athlete kept');
  return { phone, athleteId, codes: outcome.recoveryCodes ?? [] };
}

describe('signing in by email on a new device — #3908, ADR 0105 D-2.3', () => {
  it('asks by username, sealed, types the mailed code, and signs in as the same athlete', async () => {
    const { world, send, card } = await hosted();
    const { athleteId } = await anna(world, send, card);

    const newPhone = device(send, world);
    expect(await newPhone.port.current()).toEqual({ kind: 'not-connected' });
    const pathsBefore = send.paths.length;
    expect(await newPhone.port.requestSignInMail(card, 'anna_r')).toEqual({ kind: 'asked' });
    const [mail] = await mailed(world, 1);
    expect(mail?.address).toBe('anna@example.org');

    expect(await newPhone.port.recover(card, mail?.token ?? '', false, true)).toEqual({
      kind: 'connected',
    });
    // Read back as the screen reads it: the instance says this is Anna, the same athlete.
    expect(await newPhone.port.current()).toMatchObject({
      kind: 'connected',
      displayName: 'Anna',
    });
    expect(readInstanceAccount(newPhone.storage)?.instanceAthleteId).toBe(athleteId);
    // Sealed both ways: neither the name nor the code crossed the wire in plaintext.
    const since = send.paths.slice(pathsBefore);
    expect(since).not.toContain('/v1/auth/recover/email');
    expect(since).not.toContain('/v1/auth/recover');
  });

  it('asks by address, as typed, in any case, and the code as it reads in the mail', async () => {
    const { world, send, card } = await hosted();
    const { athleteId } = await anna(world, send, card);
    const newPhone = device(send, world);
    expect(await newPhone.port.requestSignInMail(card, '  Anna@Example.org ')).toEqual({
      kind: 'asked',
    });
    const [mail] = await mailed(world, 1);
    expect(
      await newPhone.port.recover(card, ` ${(mail?.token ?? '').toUpperCase()} `, false, true),
    ).toEqual({ kind: 'connected' });
    expect(readInstanceAccount(newPhone.storage)?.instanceAthleteId).toBe(athleteId);
  });

  it('says the same whether or not the name or address exists, and mails nobody who has no established address', async () => {
    const { world, send, card } = await hosted();
    // Anna's address is still in its first week: it signs nobody in yet.
    await anna(world, send, card, false);
    const newPhone = device(send, world);
    for (const who of ['nobody', 'nobody@example.org', 'anna_r', 'anna@example.org']) {
      expect(await newPhone.port.requestSignInMail(card, who), who).toEqual({ kind: 'asked' });
    }
    await queueDrained();
    expect(world.mail).toEqual([]);
  });

  it('refuses a code the instance never mailed, and one already spent, in the mail’s words', async () => {
    const { world, send, card } = await hosted();
    await anna(world, send, card);
    const stranger = device(send, world);
    expect(await stranger.port.recover(card, 'aaaa-bbbb-cccc', false, true)).toEqual({
      kind: 'refused',
      text: MAILED_RECOVER_REFUSAL_TEXT.code_unknown,
    });
    expect(await stranger.port.current()).toEqual({ kind: 'not-connected' });

    expect((await stranger.port.requestSignInMail(card, 'anna_r')).kind).toBe('asked');
    const [mail] = await mailed(world, 1);
    expect((await stranger.port.recover(card, mail?.token ?? '', false, true)).kind).toBe(
      'connected',
    );
    const third = device(send, world);
    expect(await third.port.recover(card, mail?.token ?? '', false, true)).toEqual({
      kind: 'refused',
      text: MAILED_RECOVER_REFUSAL_TEXT.code_used,
    });
    expect(await third.port.current()).toEqual({ kind: 'not-connected' });
  });

  it('refuses a code typed after its 30 minutes', async () => {
    const { world, send, card } = await hosted();
    await anna(world, send, card);
    const newPhone = device(send, world);
    await newPhone.port.requestSignInMail(card, 'anna_r');
    const [mail] = await mailed(world, 1);
    world.clock.ms += MAILED_CODE_LIFETIME_MS;
    expect(await newPhone.port.recover(card, mail?.token ?? '', false, true)).toEqual({
      kind: 'refused',
      text: MAILED_RECOVER_REFUSAL_TEXT.code_expired,
    });
  });

  it('refuses a code mailed to an address the account has since cleared', async () => {
    const { world, send, card } = await hosted();
    const { phone, codes } = await anna(world, send, card);
    const newPhone = device(send, world);
    await newPhone.port.requestSignInMail(card, 'anna@example.org');
    const [mail] = await mailed(world, 1);
    // Past its first week, clearing the address needs one of Anna's codes.
    expect(await phone.port.clearRecoveryAddress('anna@example.org', codes[0] ?? '')).toEqual({
      kind: 'done',
    });
    expect(await newPhone.port.recover(card, mail?.token ?? '', false, true)).toEqual({
      kind: 'refused',
      text: MAILED_RECOVER_REFUSAL_TEXT.address_unbound,
    });
    expect(await newPhone.port.current()).toEqual({ kind: 'not-connected' });
  });

  it('says when a name has asked too often, as the instance counts it', async () => {
    const { world, send, card } = await hosted();
    await anna(world, send, card);
    const newPhone = device(send, world);
    for (let asked = 0; asked < 3; asked += 1) {
      expect(await newPhone.port.requestSignInMail(card, 'anna_r')).toEqual({ kind: 'asked' });
    }
    expect(await newPhone.port.requestSignInMail(card, 'anna_r')).toEqual({
      kind: 'refused',
      text: SIGN_IN_MAIL_REFUSAL_TEXT.rate_limited,
    });
  });

  it('says so where the instance sends no mail, or takes no usernames', async () => {
    const off = await hosted({ usernames: 'on', emailRecovery: false });
    expect(await device(off.send, off.world).port.requestSignInMail(off.card, 'anna_r')).toEqual({
      kind: 'refused',
      text: SIGN_IN_MAIL_REFUSAL_TEXT.not_found,
    });
    const nameless = await hosted({ usernames: 'off' });
    const asked = device(nameless.send, nameless.world).port;
    expect(await asked.requestSignInMail(nameless.card, 'anna_r')).toEqual({
      kind: 'refused',
      text: SIGN_IN_MAIL_REFUSAL_TEXT.not_found,
    });
    // An address is still asked for there: the instance mails by address.
    expect(await asked.requestSignInMail(nameless.card, 'anna@example.org')).toEqual({
      kind: 'asked',
    });
  });

  it('sends nothing for an empty name, a link in place of a code, or from a copy that may not seal', async () => {
    const { world, send, card } = await hosted();
    const newPhone = device(send, world);
    const before = send.paths.length;
    expect(await newPhone.port.requestSignInMail(card, '   ')).toEqual({
      kind: 'refused',
      text: SIGN_IN_MAIL_REFUSAL_TEXT.empty,
    });
    expect(
      await newPhone.port.recover(card, 'https://ride.example/recover#t', false, true),
    ).toEqual({ kind: 'refused', text: MAILED_RECOVER_REFUSAL_TEXT.link });
    expect(await newPhone.port.recover(card, '', false, true)).toEqual({
      kind: 'refused',
      text: MAILED_RECOVER_REFUSAL_TEXT.empty,
    });
    expect(send.paths.slice(before)).toEqual([]);
    const website = device(send, world, LOADED_FROM_A_WEBSITE);
    const refused = await website.port.requestSignInMail(card, 'anna_r');
    expect(refused.kind).toBe('refused');
    expect(send.paths.slice(before)).toEqual([]);
  });

  it('asks unsigned: no device key is asked for and no local athlete is made', async () => {
    const { world, send, card } = await hosted();
    await anna(world, send, card);
    const store = createStoreHarness();
    harnesses.push(store);
    const asked = { key: 0, athlete: 0 };
    const port = createInstancePort({
      storage: deviceStorage(),
      loadedFrom: LOADED_LOCALLY,
      ensureLocalAthlete: () => {
        asked.athlete += 1;
        return store.write(async (open) => ensureLocalAthlete(open, NOW));
      },
      signingKey: () => {
        asked.key += 1;
        return store.write(async (open) => ensureDeviceSigningKey(open, LOCAL_ATHLETE));
      },
      send,
      now: () => world.clock.ms,
    });
    expect(await port.requestSignInMail(card, 'anna_r')).toEqual({ kind: 'asked' });
    expect(asked).toEqual({ key: 0, athlete: 0 });
    expect((await mailed(world, 1)).length).toBe(1);
  });

  it('sends nothing when this device holds a different pin for the origin, as a recovery would not (#1207)', async () => {
    const { world, send, card } = await hosted();
    await anna(world, send, card);
    const newPhone = device(send, world);
    writeInstanceAccount(newPhone.storage, {
      origin: testing.TEST_ORIGIN,
      instanceAthleteId: 'held',
      pin: 'A'.repeat(52),
    });
    expect(await newPhone.port.requestSignInMail(card, 'anna_r')).toEqual({
      kind: 'refused',
      text: CONNECT_REFUSAL_TEXT.pin_differs,
    });
    await queueDrained();
    expect(world.mail).toEqual([]);
  });
});
