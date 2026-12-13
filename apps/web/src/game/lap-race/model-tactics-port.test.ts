// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #2710: the device's tactics port, **read back through the real instance**
 * (#2709's routes, sealed, as `apps/instance`'s own test world serves them,
 * read by a computed `import()` — test code only, as
 * `instance/sealed-routes.test.ts` reads it). A race state the race built is
 * sent, the model's answer comes back, and the race logs it as a decision; a
 * withdrawn consent, a busy instance and a model with no answer each come back
 * as a refusal the race logs and rides past.
 *
 * And the port's own edges: no session sends nothing, and an answer it
 * cannot read is never an offer.
 *
 * ⚠️ **One instance serves the whole file** (#3748). Starting one — a database
 * file, the instance's keys, a listener, and each rider's sealed sign-in — is
 * the bulk of what a case costs, and under the merge queue's shard the first
 * case that did it all took 5.4 s of Vitest's 5 s. It is done once, in
 * `beforeAll`, and the race the cases ask about is built once beside it. What a
 * case needs of its own is a rider the other cases have not touched (consent,
 * the model slot and the rate limit are each per rider) and the model's answer,
 * which {@link answering} sets; neither is shared, so the cases still read as
 * they did against an instance of their own.
 */

import { kilograms } from '@onyourleft/domain';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { DEFAULT_RIDING_POSITION, rideConditionsFor } from '../rider';
import { circuitRoute } from '../route-fixtures-testing';
import { startLapRaceModel, answerLapRaceModel, askLapRaceModel } from './model-race';
import {
  createModelTacticsPort,
  readTacticsStatus,
  type ModelTacticsPort,
  type TacticsChannel,
  type TacticsSession,
} from './model-tactics-port';
import { lapRaceBotConditions, startLapRaceRide, stepLapRaceRide } from './ride-race';

interface World {
  call(
    method: string,
    path: string,
    options?: { body?: unknown; token?: string },
  ): Promise<{ status: number; body: unknown }>;
  close(): Promise<void>;
}

interface SyncTesting {
  syncWorld(
    count: number,
    options?: { tactics?: Readonly<Record<string, unknown>> },
  ): Promise<{ world: World; riders: { token: string }[] }>;
}

interface TacticsTesting {
  readonly OFFERED: unknown;
  readonly TEST_TACTICS_MODEL: { readonly baseUrl: URL };
  chatServer(answer: (body: Readonly<Record<string, unknown>>) => string | undefined): {
    readonly fetch: typeof globalThis.fetch;
    readonly requests: { url: string; body: Readonly<Record<string, unknown>> }[];
  };
}

const INSTANCE = (path: string): string =>
  new URL(`../../../../instance/src/${path}`, import.meta.url).href;

type ModelAnswer = (body: Readonly<Record<string, unknown>>) => string | undefined;

/** How many riders the one instance signs in: case 1 uses one, case 2 two, cases 3 and 4 one each. */
const RIDERS = 5;

let sync: SyncTesting;
let tactics: TacticsTesting;
let world: World;
let server: ReturnType<TacticsTesting['chatServer']>;
let ports: ModelTacticsPort[];
let theAsk: ReturnType<typeof askSoFar>;
/** What the instance's local model answers now; each case sets it with {@link answering}. */
let modelAnswer: ModelAnswer = () => undefined;

beforeAll(async () => {
  sync = (await import(/* @vite-ignore */ INSTANCE('sync/sync-testing.ts'))) as SyncTesting;
  tactics = (await import(
    /* @vite-ignore */ INSTANCE('analysis/tactics-testing.ts')
  )) as TacticsTesting;
  server = tactics.chatServer((body) => modelAnswer(body));
  const signedIn = await sync.syncWorld(RIDERS, {
    tactics: { local: tactics.OFFERED, fetch: server.fetch },
  });
  world = signedIn.world;
  ports = signedIn.riders.map((rider) =>
    createModelTacticsPort({
      session: () =>
        Promise.resolve({
          kind: 'open',
          token: rider.token,
          channel: { call: (method, path, options) => world.call(method, path, options) },
        }),
    }),
  );
  theAsk = askSoFar();
});

afterAll(async () => {
  await world.close();
});

afterEach(async () => {
  // A case that failed part-way must not leave the one model slot held for the next.
  for (const port of ports) await port.endTacticsRace();
  vi.restoreAllMocks();
});

/** The model's answer for the case that sets it. */
function answering(answer: ModelAnswer): void {
  modelAnswer = answer;
}

/** A race of seven bots a few seconds in, as the device holds one. */
function raceSoFar() {
  vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(
    <T extends ArrayBufferView>(array: T): T => {
      (array as unknown as Uint32Array)[0] = 5;
      return array;
    },
  );
  const profile = circuitRoute(100, () => 0);
  const started = startLapRaceRide({
    choice: { laps: 3, bots: 7, tier: 'brisk', itemsOn: false },
    profile,
    conditions: lapRaceBotConditions(
      profile,
      rideConditionsFor(kilograms(75), DEFAULT_RIDING_POSITION),
    ),
    riderDistance: 0,
    lineOffset: 0,
    storage: undefined,
    draft: true,
    riderMassKilograms: 75,
    model: true,
  });
  vi.restoreAllMocks();
  if (started === undefined) throw new Error('a circuit starts a race');
  return stepLapRaceRide(
    { ...started, countdownLeftMs: 0 },
    { ticks: 100, along: 40, riderWatts: 220 },
  );
}

/** The ask the race makes of its instance a few seconds in: one bot's, as `GameView` would send it. */
function askSoFar() {
  const ride = raceSoFar();
  const asking = askLapRaceModel(
    ride.model ?? startLapRaceModel(),
    ride.race,
    ride.bots,
    ride.conditions,
    ride.seed,
    true,
    true,
    220 / 75,
  );
  if (asking.send === undefined) throw new Error('a race a few seconds in has a bot to ask about');
  return { ride, model: asking.model, send: asking.send };
}

/** The model's pick of the first move on the menu it was held to: the reason first (#2836). */
const firstOnTheMenu = (body: Readonly<Record<string, unknown>>): string => {
  const format = JSON.stringify(body.format);
  const move = /"move":\{"type":"string","enum":\["([a-z-]+)"/.exec(format)?.[1];
  return JSON.stringify({ reason: 'my-terrain', move, effort: 'threshold' });
};

describe('the tactics port, through the real instance (#2709’s routes)', () => {
  it('offers, records a consent, warms the model, and brings back one bot’s decision the race logs', async () => {
    answering(firstOnTheMenu);
    const port = ports[0]!;
    const before = await port.tacticsStatus();
    expect(before).toEqual({
      kind: 'offered',
      instance: 'https://ride.example',
      modelAddress: tactics.TEST_TACTICS_MODEL.baseUrl.href,
      consented: false,
    });
    if (before.kind !== 'offered') return;
    const after = await port.recordTacticsConsent(before);
    expect(after).toMatchObject({ kind: 'offered', consented: true });
    expect(await port.tacticsStatus()).toMatchObject({ consented: true });

    expect(await port.startTacticsRace()).toEqual({ kind: 'answer', body: { warming: true } });

    const { ride, model, send } = theAsk;
    const offered = send.input.you.menu[0]!;
    expect(offered.move).not.toBe('sit-in');
    const reply = await port.decideTactics(send.input);
    expect(reply).toEqual({
      kind: 'answer',
      body: { reason: 'my-terrain', move: offered.move, effort: 'threshold' },
    });
    const logged = answerLapRaceModel(model, ride.race, send.ask, reply);
    // The race logs it for the bot it asked about, the target the menu's own.
    expect(logged.log.at(-1)).toMatchObject({
      outcome: 'decision',
      bot: send.input.you.bot,
      why: 'my-terrain',
      moves: [{ ...offered, bot: send.input.you.bot, effort: 'threshold' }],
    });
    // The model was asked about the very ask the device sent: its bot, its cues and its menu, last.
    const asked = server.requests.at(-1)?.body.messages as { content: string }[];
    const lines = (asked.at(-1)?.content ?? '').split('\n');
    expect(JSON.parse((lines.at(-1) ?? '').slice('You: '.length))).toEqual(send.input.you);
    expect(lines[0]).toContain(JSON.stringify(send.input.field));
    await port.endTacticsRace();
  });

  it('comes back refused after a withdrawal, and for a second rider while one races (D-5.4, D-6.3)', async () => {
    answering(firstOnTheMenu);
    const [one, two] = [ports[1]!, ports[2]!];
    for (const port of [one, two]) {
      const status = await port.tacticsStatus();
      if (status.kind === 'offered') await port.recordTacticsConsent(status);
    }
    const { input } = theAsk.send;
    expect((await one.startTacticsRace()).kind).toBe('answer');
    expect(await two.startTacticsRace()).toEqual({ kind: 'refused', code: 'tactics_busy' });
    expect(await two.decideTactics(input)).toEqual({ kind: 'refused', code: 'tactics_busy' });
    await one.endTacticsRace();

    expect(await one.withdrawTacticsConsent()).toMatchObject({ kind: 'offered', consented: false });
    expect(await one.decideTactics(input)).toEqual({
      kind: 'refused',
      code: 'tactics_consent_required',
    });
  });

  it('comes back refused when the model gave no decision, or one off the menu the race then logs as none', async () => {
    answering(() => undefined);
    const port = ports[3]!;
    const status = await port.tacticsStatus();
    if (status.kind === 'offered') await port.recordTacticsConsent(status);
    const { ride, model, send } = theAsk;
    const failed = await port.decideTactics(send.input);
    expect(failed).toEqual({ kind: 'refused', code: 'tactics_failed' });
    expect(answerLapRaceModel(model, ride.race, send.ask, failed).log.at(-1)).toMatchObject({
      outcome: 'failed',
      reason: 'tactics_failed',
      bot: send.input.you.bot,
    });
  });

  it('refuses, at the instance, a move the device did not offer (#2836)', async () => {
    answering(() => JSON.stringify({ reason: 'finish-near', move: 'kick' }));
    const port = ports[4]!;
    const status = await port.tacticsStatus();
    if (status.kind === 'offered') await port.recordTacticsConsent(status);
    const { ride, model, send } = theAsk;
    // Five seconds into three laps, no bot's menu has a kick on it.
    expect(send.input.you.menu.map((entry) => entry.move)).not.toContain('kick');
    const reply = await port.decideTactics(send.input);
    expect(reply).toEqual({ kind: 'refused', code: 'tactics_invalid' });
    expect(answerLapRaceModel(model, ride.race, send.ask, reply).log.at(-1)).toMatchObject({
      outcome: 'invalid',
      reason: 'tactics_invalid',
    });
  });
});
describe('the tactics port’s own edges', () => {
  it('sends nothing with no session, and says so as unreachable', async () => {
    const calls: string[] = [];
    const channel: TacticsChannel = {
      call: (method, path) => {
        calls.push(`${method} ${path}`);
        return Promise.resolve({ status: 200, body: {} });
      },
    };
    let session: TacticsSession = { kind: 'closed' };
    const port = createModelTacticsPort({ session: () => Promise.resolve(session) });
    expect(await port.tacticsStatus()).toEqual({ kind: 'unreachable' });
    expect(await port.startTacticsRace()).toEqual({ kind: 'unreachable' });
    expect(calls).toEqual([]);
    session = { kind: 'open', token: 't', channel };
    await port.endTacticsRace();
    expect(calls).toEqual(['POST /v1/analysis/tactics/end']);
  });

  it('is unreachable when a call throws, or the session cannot be had', async () => {
    const throwing = createModelTacticsPort({
      session: () =>
        Promise.resolve({
          kind: 'open',
          token: 't',
          channel: { call: () => Promise.reject(new Error('offline')) },
        }),
    });
    expect(await throwing.decideTactics({} as never)).toEqual({ kind: 'unreachable' });
    const noSession = createModelTacticsPort({
      session: () => Promise.reject(new Error('no keys')),
    });
    expect(await noSession.withdrawTacticsConsent()).toEqual({ kind: 'unreachable' });
  });

  it('reads a status field by field, and never offers on one it cannot read', () => {
    const offered = {
      offered: true,
      instance: 'https://i',
      modelAddress: 'http://127.0.0.1/v1',
      consent: null,
      consented: false,
    };
    expect(readTacticsStatus({ status: 200, body: offered })).toEqual({
      kind: 'offered',
      instance: 'https://i',
      modelAddress: 'http://127.0.0.1/v1',
      consented: false,
    });
    // #4004: an AI service on the project's hosted instance's own key, said as such; only `true` counts.
    expect(readTacticsStatus({ status: 200, body: { ...offered, hosted: true } })).toMatchObject({
      kind: 'offered',
      hosted: true,
    });
    expect(
      readTacticsStatus({ status: 200, body: { ...offered, hosted: 'yes' } }),
    ).not.toHaveProperty('hosted');
    expect(
      readTacticsStatus({ status: 200, body: { ...offered, offered: false, modelAddress: null } }),
    ).toEqual({
      kind: 'not-offered',
    });
    for (const body of [
      null,
      [],
      'yes',
      { ...offered, offered: 'true' },
      { ...offered, consented: 1 },
      { ...offered, modelAddress: null },
      { ...offered, instance: '' },
      { ...offered, instance: 'x'.repeat(2_049) },
    ]) {
      expect(readTacticsStatus({ status: 200, body })).toEqual({ kind: 'unreachable' });
    }
    expect(readTacticsStatus({ status: 503, body: offered })).toEqual({ kind: 'unreachable' });
  });

  it('reads a consent the hosted sign-up held as `unconfirmed`, and no other refusal (#3983)', async () => {
    const answering = (status: number, body: unknown) =>
      createModelTacticsPort({
        session: () =>
          Promise.resolve({
            kind: 'open',
            token: 't',
            channel: { call: () => Promise.resolve({ status, body }) },
          }),
      });
    const consent = { instance: 'https://i', modelAddress: 'http://127.0.0.1/v1' };
    expect(
      await answering(403, {
        error: { code: 'account_unconfirmed', message: 'Confirm.' },
      }).recordTacticsConsent(consent),
    ).toEqual({ kind: 'unconfirmed' });
    expect(
      await answering(403, { error: { code: 'not_eligible' } }).recordTacticsConsent(consent),
    ).toEqual({ kind: 'unreachable' });
    expect(
      await answering(400, { error: { code: 'account_unconfirmed' } }).recordTacticsConsent(
        consent,
      ),
    ).toEqual({ kind: 'unreachable' });
  });

  it('keeps a refusal’s code only when it is a code', async () => {
    const answering = (body: unknown) =>
      createModelTacticsPort({
        session: () =>
          Promise.resolve({
            kind: 'open',
            token: 't',
            channel: { call: () => Promise.resolve({ status: 429, body }) },
          }),
      });
    expect(await answering({ error: { code: 'rate_limited' } }).startTacticsRace()).toEqual({
      kind: 'refused',
      code: 'rate_limited',
    });
    expect(await answering({ error: { code: 'Not A Code!' } }).startTacticsRace()).toEqual({
      kind: 'refused',
    });
    expect(await answering(null).startTacticsRace()).toEqual({ kind: 'refused' });
  });
});
